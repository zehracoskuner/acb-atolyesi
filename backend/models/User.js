// backend/models/User.js
import mongoose from "mongoose";
import { termsStatus } from "../config/terms.js";
import { HUMAN_ACCOUNT, CHARACTER_ACCOUNT, humanAccounts, isHumanAccount } from "../config/accountTypes.js";

export const userEmailIndex = { name: "unique_user_email", unique: true, partialFilterExpression: { email: { $type: "string" } } };
export const googleBindingIndex = { name: "unique_confirmed_google_binding", unique: true,
  partialFilterExpression: { googleBindingVersion: 1, googleId: { $type: "string" } } };
const humanDefault = value => function () { return isHumanAccount(this) ? value : undefined; };
const authFields = new Set([
  "email", "sifreHash", "authProvider", "googleId", "googleBindingVersion", "emailVerified", "passwordRecovery",
  "emailVerifyToken", "emailVerifyExpires", "emailVerifyOtp", "emailVerifyOtpExpires",
  "passwordResetToken", "passwordResetExpires", "passwordResetOtp", "passwordResetOtpExpires",
  "birthYear", "profileComplete", "termsVersion", "termsAcceptedAt",
]);

const passwordRecoverySchema = new mongoose.Schema({
  revision: String,
  sendWindowEndsAt: Date,
  sends: Number,
  sentAt: Date,
  attemptWindowEndsAt: Date,
  attempts: Number,
  challenge: {
    id: String,
    digest: String,
    expiresAt: Date,
    passwordFingerprint: String,
    attempts: Number,
  },
}, { _id: false });

const userSchema = new mongoose.Schema(
  {
    accountType: {
      type: String, enum: [HUMAN_ACCOUNT, CHARACTER_ACCOUNT], default: HUMAN_ACCOUNT, immutable: true,
      required() { return this.isNew; },
    },
    characterQuotaRevision: { type: Number, select: false },
    journalPinRevision: { type: Number, select: false },
    removedAvatarCase: { type: String, default: "" },
    removedBannerCase: { type: String, default: "" },
    kullaniciAdi: {
      type:   String,
      required() { return this.accountType === CHARACTER_ACCOUNT; },
      trim:   true,
      unique: true,
      sparse: true,
      index:  true,
    },
    email: {
      type:      String,
      required() { return isHumanAccount(this); },
      lowercase: true,
      trim:      true,
    },

    sifreHash: { type: String, default: humanDefault(null), required: false },

    authProvider: {
      type:    String,
      enum:    ["local", "google", "both"],
      default: humanDefault("local"),
    },

    birthYear: { type: Number, default: humanDefault(null), min: 1900, validate: v => v === null || Number.isInteger(v) },
    matureAcknowledgements: [{ type: mongoose.Schema.Types.ObjectId, ref: "Work" }],
    profileComplete: { type: Boolean, default: humanDefault(true) },

    // No automatic/backfilled consent for existing users or pending Google accounts.
    termsVersion: { type: String, default: humanDefault(null) },
    termsAcceptedAt: { type: Date, default: humanDefault(null) },

    // İlk giriş karşılama/tanıtım turu kullanıcıya gösterildi mi?
    tourCompleted: { type: Boolean, default: false },
    tourProgress: { type: Map, of: String, default: () => ({}) },

    googleId: { type: String, default: humanDefault(null) },
    googleBindingVersion: { type: Number, select: false },

    emailVerified:      { type: Boolean, default: humanDefault(false) },
    emailVerifyToken:   { type: String,  default: humanDefault(null) },
    emailVerifyExpires: { type: Date,    default: humanDefault(null) },

    passwordResetToken:   { type: String, default: humanDefault(null) },
    passwordResetExpires: { type: Date,   default: humanDefault(null) },

    passwordResetOtp:        { type: String, default: humanDefault(null) },
    passwordResetOtpExpires: { type: Date,   default: humanDefault(null) },
    passwordRecovery: { type: passwordRecoverySchema, select: false },

    emailVerifyOtp:          { type: String, default: humanDefault(null) },
    emailVerifyOtpExpires:   { type: Date,   default: humanDefault(null) },

    experienceLevel: {
      type:    String,
      enum:    ["no-experience", "beginner", "experienced"],
      default: "no-experience",
    },

    settings: {
      theme: { type: String, enum: ["light", "dark", "sepia"], default: "light" },
      developmentCoach: { type: String, enum: ["undecided", "enabled", "disabled"], default: "undecided" },
    },
    liveWritingResultAppearance: {
      type: new mongoose.Schema({ themeId: String, motion: Boolean }, { _id: false }),
      select: false,
    },
    chapterAiConsentAt: { type: Date, select: false },

    // ── Rol sistemi ──────────────────────────────────────────
    // "user"       → normal kullanıcı
    // "moderator"  → içerik + yorum onayı yapabilir, ban atamaz
    // "admin"      → tam yetki, ban atar
    // "banned"     → platforma erişim tamamen engellendi (50+ şikayet)
    role: {
      type:    String,
      enum:    ["user", "moderator", "admin", "banned", CHARACTER_ACCOUNT],
      default() { return isHumanAccount(this) ? "user" : CHARACTER_ACCOUNT; },
      index:   true,
    },

    // ── Kısıtlı ban türleri (role'dan bağımsız) ──────────────
    // commentBanned: true → yorumları pending_review'a düşer, mod onaylar
    // contentBanned: true → bölüm/eser paylaşımları pending_review'a düşer
    // İkisi aynı anda aktif olabilir, birbirini etkilemez.
    commentBanned: {
      type:    Boolean,
      default: false,
      index:   true,
    },
    contentBanned: {
      type:    Boolean,
      default: false,
      index:   true,
    },

    // Ban meta — admin neden banladı, ne zaman
    banMeta: {
      commentBannedAt:     { type: Date,   default: null },
      commentBannedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      commentBanReason:    { type: String, default: "" },
      contentBannedAt:     { type: Date,   default: null },
      contentBannedBy:     { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      contentBanReason:    { type: String, default: "" },
      fullBannedAt:        { type: Date,   default: null },
      fullBannedBy:        { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      fullBanReason:       { type: String, default: "" },
    },
    warnings: [{
      message:  { type: String, default: "" },
      issuedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
      issuedAt: { type: Date, default: Date.now },
      reportId: { type: mongoose.Schema.Types.ObjectId, ref: "Report", default: null },
    }],

    library: [{ type: mongoose.Schema.Types.ObjectId, ref: "Work" }],

    avatarUrl:   { type: String, default: "" },
    bannerImage: { type: String, default: "" },
    bio:         { type: String, default: "" },
    location:    { type: String, default: "" },
    website:     { type: String, default: "" },

    followers: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    following: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
    blockedCharacters: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }], select: false },

    // ── Yazma serisi (streak) ────────────────────────────────
    currentStreak: { type: Number, default: 0 },
    longestStreak: { type: Number, default: 0 },
    lastWriteDate: { type: Date, default: null },
  },
  { timestamps: true }
);

userSchema.index({ email: 1 }, userEmailIndex);
// Existing duplicate subjects remain readable for diagnostics. Every new binding must be unique.
userSchema.index({ googleId: 1 }, googleBindingIndex);
userSchema.index({ googleId: 1, accountType: 1 }, { name: "google_subject_lookup" });

userSchema.pre("validate", function () {
  if (this.accountType === CHARACTER_ACCOUNT) {
    for (const field of authFields) {
      if (this.get(field) !== undefined) this.invalidate(field, "Character accounts cannot store identity credentials.");
    }
    if (!/^[a-zA-Z0-9_]{3,30}$/.test(this.kullaniciAdi || "")) this.invalidate("kullaniciAdi", "Invalid character username.");
    if (this.role !== CHARACTER_ACCOUNT) this.invalidate("role", "Character accounts require the character role.");
  } else if (this.role === CHARACTER_ACCOUNT) {
    this.invalidate("role", "The character role requires a character account.");
  }
});

// Query updates do not run document validation. The member mutation paths
// may update identity and role fields on human accounts only.
userSchema.pre(["updateOne", "updateMany", "findOneAndUpdate"], function () {
  const update = this.getUpdate() || {};
  if (Array.isArray(update)) throw new Error("User aggregation pipeline updates are unsupported.");
  const fields = Object.entries(update).flatMap(([key, value]) => key.startsWith("$") ? Object.keys(value || {}) : [key]);
  if (fields.some(field => field === "role" || authFields.has(field))) this.setQuery({ $and: [this.getFilter(), humanAccounts] });
});

userSchema.methods.toSafeJSON = function () {
  return {
    ...termsStatus(this),
    id:              this._id,
    _id:             this._id,
    kullaniciAdi:    this.kullaniciAdi,
    email:           this.email,
    emailVerified:   this.emailVerified,
    hasPassword:     !!this.sifreHash,
    avatarUrl:       this.avatarUrl,
    authProvider:    this.authProvider,
    birthYear:       this.birthYear,
    profileComplete: this.profileComplete && Number.isInteger(this.birthYear),
    canChooseUsername: this.profileComplete === false || !this.kullaniciAdi,
    tourCompleted:   this.tourCompleted,
    tourProgress:    Object.fromEntries(this.tourProgress || []),
    experienceLevel: this.experienceLevel,
    settings:        this.settings,
    role:            this.role,
    commentBanned:   this.commentBanned,
    contentBanned:   this.contentBanned,
    currentStreak:   this.currentStreak,
    longestStreak:   this.longestStreak,
    lastWriteDate:   this.lastWriteDate,
    createdAt:       this.createdAt,
  };
};

userSchema.statics.isValidUsername = function (str) {
  return /^[a-zA-Z0-9_]{3,30}$/.test(str);
};

const User = mongoose.model("User", userSchema);
export default User;
