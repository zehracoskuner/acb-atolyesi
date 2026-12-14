import { humanAccounts } from "../config/accountTypes.js";
import User from "../models/User.js";

// Serialize creation of private data with account erasure, including requests
// authenticated before the account was erased.
export async function lockActiveAccount(id, session) {
  const { matchedCount } = await User.updateOne({ _id: id, ...humanAccounts },
    { $inc: { __v: 1 } }, { session, timestamps: false });
  if (!matchedCount) throw Object.assign(new Error("Hesap artık etkin değil."), { status: 401 });
}
