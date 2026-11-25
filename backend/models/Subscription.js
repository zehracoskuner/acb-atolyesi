import mongoose from "mongoose";
import { humanAccounts } from "../config/accountTypes.js";
import User from "./User.js";
import { quotaFields } from "./SubscriptionPlan.js";

const { ObjectId } = mongoose.Schema.Types;
const schema = new mongoose.Schema({
  author: { type: ObjectId, ref: "User", required: true, immutable: true },
  plan: { type: ObjectId, ref: "SubscriptionPlan", required: true },
  source: { type: String, enum: ["admin_grant", "paid"], required: true, immutable: true },
  grantedBy: { type: ObjectId, ref: "User", required() { return this.source === "admin_grant"; } },
  status: { type: String, enum: ["pending", "active", "expired", "canceled"], required: true },
  startsAt: { type: Date, required: true },
  endsAt: { type: Date, required: true },
  ...quotaFields,
  aiUsageUsed: { type: Number, default: 0, min: 0, required: true, validate: Number.isSafeInteger },
  paymentProvider: { type: String, trim: true, maxlength: 40 },
  paymentSubscriptionId: { type: String, trim: true, maxlength: 160 },
  paymentCustomerId: { type: String, trim: true, maxlength: 160 },
}, { timestamps: true });

schema.pre("validate", async function () {
  if (this.startsAt >= this.endsAt) this.invalidate("endsAt", "The end must be after the start.");
  if (Boolean(this.paymentProvider) !== Boolean(this.paymentSubscriptionId) ||
      (this.paymentCustomerId && !this.paymentProvider) ||
      (this.source !== "paid" && this.paymentProvider)) {
    this.invalidate("paymentProvider", "Payment references require a paid subscription and a provider subscription ID.");
  }
  if (this.isNew && this.author && !await User.exists({ _id: this.author, ...humanAccounts }).session(this.$session())) {
    this.invalidate("author", "Subscriptions require a human author.");
  }
});

schema.index({ author: 1, source: 1 }, { unique: true });
schema.index({ paymentProvider: 1, paymentSubscriptionId: 1 }, {
  unique: true,
  partialFilterExpression: { paymentProvider: { $type: "string" }, paymentSubscriptionId: { $type: "string" } },
});

export default mongoose.model("Subscription", schema);
