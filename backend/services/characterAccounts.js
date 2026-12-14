import mongoose from "mongoose";
import { CHARACTER_ACCOUNT, humanAccounts } from "../config/accountTypes.js";
import CharacterApplication from "../models/CharacterApplication.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Subscription from "../models/Subscription.js";
import SubscriptionPlan from "../models/SubscriptionPlan.js";
import User from "../models/User.js";
import Work from "../models/Work.js";
import { assertImageAllowed, ownedImage } from "./imageAssets.js";
import { attachCharacterImage, prepareCharacterImages, retireCharacterImages, transferCharacterImages } from "./characterApplicationImages.js";

export const characterUsernamePattern = /^[a-z0-9_]{3,30}$/;
export function characterHandle(name, id) {
  const stem = name.toLocaleLowerCase("tr").replaceAll("ı", "i").normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20) || "karakter";
  return `${stem}_${String(id).slice(-8)}`;
}

const fail = (status, code, message) => { throw Object.assign(new Error(message), { status, code }); };
const sameId = (first, second) => String(first) === String(second);
const validateId = id => {
  if (!mongoose.isObjectIdOrHexString(id)) fail(400, "INVALID_ID", "Geçersiz kimlik.");
};

function characterIdentity(value) {
  const characterName = typeof value === "string" ? value.normalize("NFKC").trim().replace(/\s+/gu, " ") : "";
  if (!characterName || characterName.length > 100) fail(400, "INVALID_CHARACTER_NAME", "Geçersiz karakter adı.");
  return { characterName, characterKey: characterName.toLocaleLowerCase("tr").normalize("NFC") };
}

function profileFields({ bio = "", avatarUrl = "" } = {}) {
  if (typeof bio !== "string" || bio.length > 500 || typeof avatarUrl !== "string" || avatarUrl.length > 2048) {
    fail(400, "INVALID_PROFILE", "Geçersiz karakter profili.");
  }
  if (avatarUrl) {
    const url = URL.parse(avatarUrl);
    if (!url || url.protocol !== "https:" || url.username || url.password) {
      fail(400, "INVALID_AVATAR", "Profil fotoğrafı için geçerli bir HTTPS adresi gerekli.");
    }
  }
  return { bio: bio.trim(), avatarUrl };
}

async function transact(operation) {
  await Promise.all([User, CharacterApplication, CharacterProfile, Subscription, SubscriptionPlan].map(model => model.init()));
  return mongoose.connection.transaction(operation);
}

async function requireAdmin(actorId, session) {
  validateId(actorId);
  if (!await User.exists({ _id: actorId, ...humanAccounts, role: "admin" }).session(session)) {
    fail(403, "ADMIN_REQUIRED", "Bu işlem için yönetici yetkisi gerekli.");
  }
}

// All entitlement and character lifecycle writes for an author contend on the
// same document. MongoDB retries conflicting transactions on a fresh snapshot.
async function lockAuthor(authorId, session, { required = true } = {}) {
  validateId(authorId);
  const result = await User.updateOne({ _id: authorId, ...humanAccounts, role: { $ne: "banned" } },
    { $inc: { characterQuotaRevision: 1 } }, { session, timestamps: false });
  if (required && !result.matchedCount) fail(403, "AUTHOR_REQUIRED", "Aktif bir insan yazar hesabı gerekli.");
}

async function requirePublishedWork(workId, authorId, session) {
  validateId(workId);
  if (!await Work.exists({ _id: workId, user: authorId, status: "published" }).session(session)) {
    fail(403, "PUBLISHED_WORK_REQUIRED", "Eser yayımlanmış ve ilgili yazara ait olmalıdır.");
  }
}

const validSubscription = now => ({ status: "active", startsAt: { $lte: now }, endsAt: { $gt: now } });
const activeCharacters = (subscription, session, except) => CharacterProfile.countDocuments({
  subscription, status: "active", ...(except ? { _id: { $ne: except } } : {}),
}).session(session);

async function findAvailableSubscription(author, session, profile) {
  const subscriptions = await Subscription.find({ author, ...validSubscription(new Date()) }).sort({ source: 1 }).session(session);
  // Keep an existing allocation when it still has capacity.
  const current = profile && subscriptions.find(subscription => sameId(subscription._id, profile.subscription));
  const candidates = current ? [current, ...subscriptions.filter(subscription => subscription !== current)] : subscriptions;
  for (const subscription of candidates) {
    if (await activeCharacters(subscription._id, session, profile?._id) < subscription.activeCharacterLimit) return subscription;
  }
  fail(409, "CHARACTER_QUOTA_EXHAUSTED", "Geçerli bir aktif karakter hakkı bulunamadı.");
}

export async function createCharacterPlan(adminId, { code, name, kind, activeCharacterLimit, aiUsageLimit, visibility, enabled }) {
  await requireAdmin(adminId, null);
  return SubscriptionPlan.create({ code, name, kind, activeCharacterLimit, aiUsageLimit, visibility, enabled });
}

export async function updateCharacterPlan(adminId, planId, { name, activeCharacterLimit, aiUsageLimit, visibility, enabled }) {
  await requireAdmin(adminId, null);
  validateId(planId);
  const plan = await SubscriptionPlan.findByIdAndUpdate(planId,
    { $set: { name, activeCharacterLimit, aiUsageLimit, visibility, enabled } }, { new: true, runValidators: true });
  if (!plan) fail(404, "PLAN_NOT_FOUND", "Paket bulunamadı.");
  return plan;
}

export async function grantFreeCharacterAccess(adminId, { authorId, planId, startsAt, endsAt }) {
  if (planId !== undefined) validateId(planId);
  return transact(async session => {
    await requireAdmin(adminId, session);
    await lockAuthor(authorId, session);
    const grant = await Subscription.findOne({ author: authorId, source: "admin_grant" }).session(session)
      || new Subscription({ author: authorId, source: "admin_grant" });
    if (planId !== undefined || grant.isNew) {
      const plan = planId && await SubscriptionPlan.findOne({ _id: planId, kind: "free", enabled: true }).session(session);
      if (!plan) fail(404, "FREE_PLAN_REQUIRED", "Etkin bir ücretsiz paket seçin.");
      if (!grant.isNew && await activeCharacters(grant._id, session) > plan.activeCharacterLimit) {
        fail(409, "CHARACTER_LIMIT_BELOW_USAGE", "Aktif karakter sayısı paket kotasını aşıyor.");
      }
      grant.set({ plan: plan._id, activeCharacterLimit: plan.activeCharacterLimit, aiUsageLimit: plan.aiUsageLimit });
    }
    const now = new Date();
    const renewed = grant.endsAt && grant.endsAt <= now && new Date(startsAt ?? now) >= grant.endsAt;
    grant.set({
      grantedBy: adminId, status: "active",
      startsAt: startsAt ?? (renewed ? now : grant.startsAt ?? now), endsAt,
    });
    if (renewed) grant.aiUsageUsed = 0;
    return grant.save({ session });
  });
}

export async function characterEntitlements(author, session = null) {
  const grants = await Subscription.find({ author, ...validSubscription(new Date()) }).session(session).lean();
  let available = 0;
  for (const grant of grants) available += Math.max(0, grant.activeCharacterLimit - await activeCharacters(grant._id, session));
  const pending = await CharacterApplication.countDocuments({ author, status: "pending" }).session(session);
  return { available: Math.max(0, available - pending), pending, entitled: grants.length > 0 };
}

async function applicationFields(application, author, { username, avatarAsset, bannerAsset }, session) {
  await assertCharacterUsernameAvailable(username, session, { application: application._id });
  await attachCharacterImage(application._id, author, "avatar", avatarAsset, session);
  await attachCharacterImage(application._id, author, "banner", bannerAsset, session);
  await retireCharacterImages(application._id, [
    ...(sameId(application.avatarAsset, avatarAsset) ? [] : [application.avatarAsset]),
    ...(sameId(application.bannerAsset, bannerAsset) ? [] : [application.bannerAsset]),
  ], session);
  application.set({ username, avatarAsset: avatarAsset ?? undefined, bannerAsset: bannerAsset ?? undefined });
}

export async function submitCharacterApplication(authorId, { workId, characterName, authorConsent, username, avatarAsset, bannerAsset }) {
  const identity = characterIdentity(characterName);
  if (authorConsent !== true) fail(400, "AUTHOR_CONSENT_REQUIRED", "Yazarın açık izni gerekli.");
  return transact(async session => {
    await lockAuthor(authorId, session);
    await requirePublishedWork(workId, authorId, session);
    const key = { work: workId, characterKey: identity.characterKey };
    const existing = await CharacterApplication.findOne(key).session(session);
    if (existing && sameId(existing.author, authorId)) return existing;
    if (existing || await CharacterProfile.exists(key).session(session)) {
      fail(409, "CHARACTER_ALREADY_EXISTS", "Bu karakter için zaten bir başvuru veya hesap var.");
    }
    const application = new CharacterApplication({
      ...identity, work: workId, author: authorId, authorConsentAt: new Date(),
    });
    if (username !== undefined) {
      if (!(await characterEntitlements(authorId, session)).available) fail(409, "CHARACTER_QUOTA_EXHAUSTED", "Kullanılabilir karakter hakkınız yok.");
      await applicationFields(application, authorId, { username, avatarAsset, bannerAsset }, session);
    }
    return application.save({ session });
  });
}

export async function editCharacterApplication(authorId, applicationId, fields) {
  validateId(applicationId);
  return transact(async session => {
    await lockAuthor(authorId, session);
    const application = await CharacterApplication.findOne({ _id: applicationId, author: authorId, status: "pending" }).session(session);
    if (!application) fail(404, "APPLICATION_NOT_FOUND", "Düzenlenebilir başvuru bulunamadı.");
    await requirePublishedWork(application.work, authorId, session);
    await applicationFields(application, authorId, fields, session);
    return application.save({ session });
  });
}

async function assertCharacterUsernameAvailable(username, session, { user, application } = {}) {
  if (typeof username !== "string" || !characterUsernamePattern.test(username)) {
    fail(400, "INVALID_USERNAME", "Kullanıcı adı 3–30 küçük harf, sayı veya alt çizgiden oluşmalı.");
  }
  if (username.startsWith("char_")) fail(400, "INVALID_USERNAME", "char_ ile başlayan kullanıcı adları ayrılmıştır.");
  if (await User.exists({ kullaniciAdi: new RegExp(`^${username}$`, "i"), ...(user ? { _id: { $ne: user } } : {}) }).session(session) ||
      await CharacterApplication.exists({ username, status: "pending", ...(application ? { _id: { $ne: application } } : {}) }).session(session)) {
    fail(409, "USERNAME_TAKEN", "Bu kullanıcı adı zaten kullanılıyor veya bir başvuruya ayrılmış.");
  }
}

export async function characterUsernameAvailability(author, username, applicationId) {
  let application;
  if (applicationId !== undefined) {
    validateId(applicationId);
    application = await CharacterApplication.exists({ _id: applicationId, author, status: "pending" });
    if (!application) fail(404, "APPLICATION_NOT_FOUND", "Düzenlenebilir başvuru bulunamadı.");
  }
  try {
    await assertCharacterUsernameAvailable(username, null, { application: application?._id });
    return { available: true };
  } catch (error) {
    if (error.code === "USERNAME_TAKEN") return { available: false, message: error.message };
    throw error;
  }
}

async function createCharacter({ author, work, characterName, characterKey, activationSource, adminId, display, application, images, preferredUsername }, session) {
  const subscription = await findAvailableSubscription(author, session);
  if (display.avatarUrl) {
    await assertImageAllowed(author, session);
    await ownedImage(display.avatarUrl, author, session);
  }
  const id = new mongoose.Types.ObjectId();
  const username = application?.username || preferredUsername || characterHandle(characterName, id);
  await assertCharacterUsernameAvailable(username, session, { application: application?._id });
  const transferred = application ? await transferCharacterImages(application, images, id, session) : {};
  await User.create([{ _id: id, accountType: CHARACTER_ACCOUNT, kullaniciAdi: username, ...display, ...transferred }], { session });
  const [profile] = await CharacterProfile.create([{
    user: id, author, work, characterName, characterKey, activationSource, activatedBy: adminId, subscription: subscription._id,
  }], { session });
  return profile;
}

export async function reviewCharacterApplication(adminId, applicationId, { decision, note = "", expectedUpdatedAt, ...display }) {
  validateId(applicationId);
  if (!["approved", "rejected"].includes(decision) || typeof note !== "string" || note.length > 500) {
    fail(400, "INVALID_REVIEW", "Geçersiz başvuru değerlendirmesi.");
  }
  if (decision === "rejected" && !note.trim()) fail(400, "REVIEW_NOTE_REQUIRED", "Reddetmek için gerekçe yazın.");
  await requireAdmin(adminId, null);
  const preview = decision === "approved" && await CharacterApplication.findOne({ _id: applicationId, status: "pending" });
  const assertUnchanged = application => {
    if (expectedUpdatedAt !== undefined && application.updatedAt?.toISOString() !== expectedUpdatedAt) {
      fail(409, "APPLICATION_CHANGED", "Başvuru değişti. Ayrıntıları yeniden açın.");
    }
  };
  if (preview) assertUnchanged(preview);
  if (preview?.avatarAsset || preview?.bannerAsset) {
    await transact(async session => {
      await lockAuthor(preview.author, session);
      if (!preview.authorConsentAt || preview.consentWithdrawnAt) fail(409, "AUTHOR_CONSENT_REQUIRED", "Yazarın açık izni gerekli.");
      await requirePublishedWork(preview.work, preview.author, session);
      await findAvailableSubscription(preview.author, session);
      await assertImageAllowed(preview.author, session);
    });
  }
  const images = preview ? await prepareCharacterImages(preview) : {};
  return transact(async session => {
    await requireAdmin(adminId, session);
    const application = await CharacterApplication.findById(applicationId).session(session);
    if (!application) fail(404, "APPLICATION_NOT_FOUND", "Başvuru bulunamadı.");
    if (application.status === decision) return application;
    if (application.status !== "pending") fail(409, "APPLICATION_CLOSED", "Başvuru kapatılmış.");
    assertUnchanged(application);
    await lockAuthor(application.author, session, { required: decision === "approved" });
    if (decision === "approved") {
      if (!application.authorConsentAt || application.consentWithdrawnAt) fail(409, "AUTHOR_CONSENT_REQUIRED", "Yazarın açık izni gerekli.");
      await requirePublishedWork(application.work, application.author, session);
      const profile = await createCharacter({
        author: application.author, work: application.work, characterName: application.characterName,
        characterKey: application.characterKey, activationSource: "approved_application", adminId,
        display: application.username ? {} : profileFields(display), application, images,
      }, session);
      application.characterUser = profile.user;
    } else {
      await retireCharacterImages(application._id, [application.avatarAsset, application.bannerAsset], session);
      application.set({ avatarAsset: undefined, bannerAsset: undefined });
    }
    application.set({ status: decision, reviewedBy: adminId, reviewedAt: new Date(), reviewNote: note.trim() });
    return application.save({ session });
  });
}

export async function createPilotCharacter(adminId, { workId, characterName, username, ...display }) {
  const identity = characterIdentity(characterName);
  return transact(async session => {
    await requireAdmin(adminId, session);
    await lockAuthor(adminId, session);
    await requirePublishedWork(workId, adminId, session);
    const key = { work: workId, characterKey: identity.characterKey };
    const existing = await CharacterProfile.findOne(key).session(session);
    if (existing?.activationSource === "admin_pilot" && sameId(existing.author, adminId)) return existing;
    if (existing || await CharacterApplication.exists(key).session(session)) {
      fail(409, "CHARACTER_ALREADY_EXISTS", "Bu karakter için zaten bir başvuru veya hesap var.");
    }
    const reserved = await CharacterApplication.exists({ author: adminId, status: "pending", username: { $type: "string" } }).session(session);
    if (reserved && !(await characterEntitlements(adminId, session)).available) {
      fail(409, "CHARACTER_QUOTA_EXHAUSTED", "Kalan karakter hakkı bekleyen başvuruya ayrılmış.");
    }
    if (username !== undefined && !username) fail(400, "INVALID_USERNAME", "Bir kullanıcı adı girin.");
    return createCharacter({ ...identity, author: adminId, work: workId, activationSource: "admin_pilot", adminId, preferredUsername: username,
      display: profileFields(display) }, session);
  });
}

export async function withdrawCharacterApplication(authorId, applicationId) {
  validateId(applicationId);
  return transact(async session => {
    await lockAuthor(authorId, session);
    const application = await CharacterApplication.findOne({ _id: applicationId, author: authorId }).session(session);
    if (!application) fail(404, "APPLICATION_NOT_FOUND", "Başvuru bulunamadı.");
    if (application.status === "withdrawn") return application;
    if (application.status === "rejected") fail(409, "APPLICATION_CLOSED", "Başvuru kapatılmış.");
    if (application.characterUser) {
      await CharacterProfile.updateOne({ user: application.characterUser, status: { $ne: "archived" } }, { $set: { status: "paused" } }, { session });
    }
    await retireCharacterImages(application._id, [application.avatarAsset, application.bannerAsset], session);
    if (!application.characterUser) application.set({ avatarAsset: undefined, bannerAsset: undefined });
    application.set({ status: "withdrawn", consentWithdrawnAt: new Date() });
    return application.save({ session });
  });
}

async function characterProfile(user, session) {
  validateId(user);
  const profile = await CharacterProfile.findOne({ user }).session(session);
  if (!profile) fail(404, "CHARACTER_NOT_FOUND", "Karakter bulunamadı.");
  return profile;
}

export async function renameLegacyCharacter(adminId, userId) {
  return transact(async session => {
    await requireAdmin(adminId, session);
    const profile = await characterProfile(userId, session);
    const filter = { _id: userId, accountType: CHARACTER_ACCOUNT };
    const user = await User.findOne(filter).select("kullaniciAdi").session(session);
    if (!user) fail(404, "CHARACTER_NOT_FOUND", "Karakter hesabı bulunamadı.");
    if (user.kullaniciAdi !== `char_${userId}`) return user.kullaniciAdi;
    const handle = characterHandle(profile.characterName, userId);
    await assertCharacterUsernameAvailable(handle, session, { user: profile.user });
    await User.updateOne({ ...filter, kullaniciAdi: user.kullaniciAdi }, { $set: { kullaniciAdi: handle } }, { session });
    return handle;
  });
}

export async function setCharacterUsername(adminId, userId, username) {
  return transact(async session => {
    await requireAdmin(adminId, session);
    const profile = await characterProfile(userId, session);
    await assertCharacterUsernameAvailable(username, session, { user: profile.user });
    const result = await User.updateOne({ _id: profile.user, accountType: CHARACTER_ACCOUNT },
      { $set: { kullaniciAdi: username } }, { session });
    if (!result.matchedCount) fail(404, "CHARACTER_NOT_FOUND", "Karakter hesabı bulunamadı.");
    return username;
  });
}

export async function updateCharacterProfile(adminId, userId, { username, displayName, bio }) {
  if (typeof displayName !== "string" || !displayName.trim() || displayName.length > 100 ||
      typeof bio !== "string" || bio.length > 500) fail(400, "INVALID_PROFILE", "Görünen adı ve biyografi uzunluğunu kontrol edin.");
  return transact(async session => {
    await requireAdmin(adminId, session);
    const profile = await characterProfile(userId, session);
    const filter = { _id: profile.user, accountType: CHARACTER_ACCOUNT };
    const account = await User.findOne(filter).select("kullaniciAdi").session(session);
    if (!account) fail(404, "CHARACTER_NOT_FOUND", "Karakter hesabı bulunamadı.");
    if (username !== account.kullaniciAdi) await assertCharacterUsernameAvailable(username, session, { user: profile.user });
    await User.updateOne(filter, { $set: { kullaniciAdi: username, bio: bio.trim() } }, { session });
    profile.displayName = displayName.trim();
    await profile.save({ session });
    return { username, displayName: profile.displayName, bio: bio.trim() };
  });
}

export async function setCharacterActivity(adminId, userId, status) {
  if (!["active", "paused", "archived"].includes(status)) fail(400, "INVALID_ACTIVITY", "Geçersiz faaliyet durumu.");
  return transact(async session => {
    await requireAdmin(adminId, session);
    const profile = await characterProfile(userId, session);
    await lockAuthor(profile.author, session, { required: status === "active" });
    if (status === "active") {
      await requirePublishedWork(profile.work, profile.author, session);
      if (profile.activationSource === "approved_application" && !await CharacterApplication.exists({
        characterUser: profile.user, work: profile.work, characterKey: profile.characterKey,
        author: profile.author, status: "approved", consentWithdrawnAt: { $exists: false },
      }).session(session)) fail(409, "AUTHOR_CONSENT_REQUIRED", "Yazarın açık izni gerekli.");
      const alreadyAllocated = profile.status === "active" && await Subscription.exists({
        _id: profile.subscription, author: profile.author, ...validSubscription(new Date()),
      }).session(session);
      if (!alreadyAllocated && await CharacterApplication.exists({
        author: profile.author, status: "pending", username: { $type: "string" },
      }).session(session) && !(await characterEntitlements(profile.author, session)).available) {
        fail(409, "CHARACTER_QUOTA_EXHAUSTED", "Kalan karakter hakkı bekleyen başvuruya ayrılmış.");
      }
      const subscription = await findAvailableSubscription(profile.author, session, profile);
      profile.subscription = subscription._id;
    }
    profile.status = status;
    return profile.save({ session });
  });
}

// Internal meter. Units are determined by backend code.
export async function consumeCharacterAiQuota(userId, units, { session, allowPending = false, now = new Date() } = {}) {
  if (!Number.isSafeInteger(units) || units < 1) fail(400, "INVALID_USAGE", "Geçersiz kullanım miktarı.");
  const consume = async session => {
    const profile = await characterProfile(userId, session);
    await lockAuthor(profile.author, session);
    if (profile.status !== "active") fail(409, "CHARACTER_PAUSED", "Karakter duraklatılmış.");
    if (!allowPending && profile.aiState !== "ready") fail(409, "CHARACTER_AI_PENDING", "Karakter yapay zekâ hazırlığını bekliyor.");
    await requirePublishedWork(profile.work, profile.author, session);
    const subscription = await Subscription.findOne({
      _id: profile.subscription, author: profile.author, ...validSubscription(now),
    }).session(session);
    if (!subscription || units > subscription.aiUsageLimit - subscription.aiUsageUsed) {
      fail(409, "AI_QUOTA_EXHAUSTED", "Geçerli bir yapay zekâ kullanım hakkı bulunamadı.");
    }
    subscription.aiUsageUsed += units;
    await subscription.save({ session });
    return { remaining: subscription.aiUsageLimit - subscription.aiUsageUsed };
  };
  return session ? consume(session) : transact(consume);
}
