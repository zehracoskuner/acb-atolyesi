import mongoose from "mongoose";
import { v2 as cloudinary } from "cloudinary";
import ImageAsset from "../models/ImageAsset.js";
import { imageEvidenceKey, readImageEvidence, storeImageEvidence } from "./imageEvidence.js";
import { assertImageAllowed } from "./imageAssets.js";

const DAY = 86_400_000;
const publicId = id => `acb-character-profiles/${id}`;
const staged = { "characterStage.kind": { $exists: true } };
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export async function stageCharacterImage(owner, kind, file) {
  const _id = new mongoose.Types.ObjectId();
  const asset = await ImageAsset.create({
    _id, owner, url: `pending:${_id}`, mime: file.mimetype, delivery: "restricted",
    characterStage: { kind, expiresAt: new Date(Date.now() + DAY), evidenceKey: imageEvidenceKey(_id, file.buffer) },
  });
  try {
    asset.evidence = await storeImageEvidence(_id, file.buffer);
    return await asset.save();
  } catch (error) {
    await ImageAsset.updateOne({ _id }, { $set: { state: "removed", "characterStage.expiresAt": new Date(Date.now() + 3_600_000) } })
      .catch(() => {}); // The original expiry still makes a failed upload eligible for cleanup.
    throw error;
  }
}

export async function attachCharacterImage(application, owner, kind, id, session) {
  if (id == null) return;
  if (!mongoose.isObjectIdOrHexString(id)) fail(400, "Geçersiz görsel kimliği.");
  const asset = await ImageAsset.findOneAndUpdate({
    _id: id, owner, state: "active", "characterStage.kind": kind, "evidence.publicId": { $exists: true }, $or: [
      { "characterStage.application": application, "characterStage.expiresAt": { $exists: false } },
      { "characterStage.application": { $exists: false }, "characterStage.expiresAt": { $gt: new Date() } },
    ],
  }, { $set: { "characterStage.application": application }, $unset: { "characterStage.expiresAt": 1 } }, { session });
  if (!asset) fail(400, "Görsel bulunamadı, süresi doldu veya başka bir başvuruya bağlı.");
}

export async function retireCharacterImages(application, ids, session) {
  await ImageAsset.updateMany({ _id: { $in: ids.filter(Boolean) }, ...staged, "characterStage.application": application },
    { $set: { state: "removed", "characterStage.expiresAt": new Date(Date.now() + 3_600_000) } }, { session });
}

export async function readPendingCharacterImage(id, actor) {
  const asset = mongoose.isObjectIdOrHexString(id) && await ImageAsset.findOne({
    _id: id, state: "active", ...staged, "evidence.publicId": { $exists: true },
    $or: [{ "characterStage.expiresAt": { $exists: false } }, { "characterStage.expiresAt": { $gt: new Date() } }],
    ...(actor.role === "admin" ? {} : { owner: actor.id }),
  });
  if (!asset) fail(404, "Başvuru görseli bulunamadı.");
  return { buffer: await readImageEvidence(asset.evidence), mime: asset.mime };
}

// Provider work is outside the MongoDB transaction. A deterministic provider key
// lets retries reuse a successful upload, while the staged row tracks cleanup.
export async function prepareCharacterImages(application) {
  const images = {};
  for (const [kind, id] of [["avatar", application.avatarAsset], ["banner", application.bannerAsset]]) {
    if (!id) continue;
    const asset = await ImageAsset.findOne({ _id: id, owner: application.author, state: "active",
      "characterStage.application": application._id, "characterStage.kind": kind });
    if (!asset) fail(409, "Başvuru görseli değişti. Başvuruyu yeniden açın.");
    const key = publicId(id);
    const bytes = await readImageEvidence(asset.evidence);
    const options = {
      public_id: key, overwrite: false, resource_type: "image", timeout: 15000,
      transformation: [{ width: kind === "avatar" ? 768 : 1600, height: kind === "avatar" ? 768 : 900, crop: "limit", quality: "auto:good" }],
    };
    let result;
    try {
      result = await new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(options, (error, value) => error ? reject(error) : resolve(value));
        stream.on("error", reject);
        stream.end(bytes);
      });
    } catch {
      result = await cloudinary.api.resource(key, { resource_type: "image", type: "upload" });
    }
    const url = URL.parse(result.secure_url);
    if (result.public_id !== key || url?.origin !== "https://res.cloudinary.com" ||
        !url.pathname.startsWith(`/${cloudinary.config().cloud_name}/image/upload/`)) fail(502, "Görsel yayına hazırlanamadı.");
    images[kind] = { id, url: url.href, version: String(result.version) };
  }
  return images;
}

export async function transferCharacterImages(application, images, user, session) {
  const fields = {};
  if (application.avatarAsset || application.bannerAsset) await assertImageAllowed(application.author, session);
  for (const [kind, id, field] of [["avatar", application.avatarAsset, "avatarUrl"], ["banner", application.bannerAsset, "bannerImage"]]) {
    const image = images[kind];
    if (String(id) !== String(image?.id)) fail(409, "Başvuru görselleri değişti. Başvuruyu yeniden inceleyin.");
    if (!id) continue;
    const result = await ImageAsset.updateOne({ _id: id, owner: application.author, state: "active",
      "characterStage.application": application._id, "characterStage.kind": kind }, {
      $set: { owner: user, url: image.url, publicId: publicId(id), providerVersion: image.version, delivery: "available" },
      $unset: { characterStage: 1 },
    }, { session });
    if (!result.matchedCount) fail(409, "Başvuru görseli artık kullanılamıyor.");
    fields[field] = image.url;
  }
  return fields;
}

export async function sweepCharacterImages(now = new Date()) {
  const items = await ImageAsset.find({ ...staged, "characterStage.expiresAt": { $lte: now } })
    .sort({ "characterStage.expiresAt": 1 }).limit(25).lean();
  for (const item of items) {
    const filter = { _id: item._id, ...staged, "characterStage.expiresAt": { $lte: now } };
    if (!await ImageAsset.findOneAndUpdate(filter, { $set: { state: "removed" } })) continue;
    try {
      for (const [key, type] of [[publicId(item._id), "upload"], [item.characterStage.evidenceKey, "authenticated"]]) {
        if (!key) continue;
        const result = await cloudinary.uploader.destroy(key, { type, resource_type: "image", invalidate: true });
        if (!["ok", "not found"].includes(result.result)) throw new Error("Image deletion unconfirmed");
      }
      await ImageAsset.deleteOne(filter);
    } catch {
      await ImageAsset.updateOne(filter, { $set: { "characterStage.expiresAt": new Date(Date.now() + 3_600_000) } });
    }
  }
}
