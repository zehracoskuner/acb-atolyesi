import mongoose from 'mongoose';
import { humanAccounts } from '../config/accountTypes.js';

const uri = process.env.AUTH_ROLLOUT_MONGO_URI;
const args = process.argv.slice(2);
const clearLegacy = args.length === 1 && args[0] === '--clear-legacy-resets';
if (!uri || (args.length && !clearLegacy)) {
  console.error('Set AUTH_ROLLOUT_MONGO_URI explicitly. Run with no arguments for an audit, or --clear-legacy-resets to remove old reset fields.');
  process.exitCode = 1;
} else {
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
    const users = mongoose.connection.collection('users');
    const subject = { googleId: { $type: 'string', $regex: /^[\x21-\x7e]{1,255}$/ } };
    const fields = ['passwordResetOtp', 'passwordResetOtpExpires', 'passwordResetToken', 'passwordResetExpires'];
    const legacy = { ...humanAccounts, $or: fields.map(field => ({ [field]: { $exists: true, $nin: [null, ''] } })) };
    const [missingGoogleSubject, conflicts, legacyResetRecords] = await Promise.all([
      users.countDocuments({ ...humanAccounts, authProvider: { $in: ['google', 'both'] }, $nor: [subject] }),
      users.aggregate([
        { $match: { ...humanAccounts, ...subject } },
        { $group: { _id: '$googleId', members: { $sum: 1 } } },
        { $match: { members: { $gt: 1 } } },
        { $group: { _id: null, subjects: { $sum: 1 }, accounts: { $sum: '$members' } } },
      ]).toArray(),
      users.countDocuments(legacy),
    ]);
    const report = { missingGoogleSubject, duplicateSubjects: conflicts[0]?.subjects ?? 0,
      accountsWithDuplicateSubjects: conflicts[0]?.accounts ?? 0, legacyResetRecords };
    if (clearLegacy) {
      const result = await users.updateMany(legacy, { $unset: Object.fromEntries(fields.map(field => [field, ''])) });
      report.clearedLegacyResetRecords = result.modifiedCount;
    }
    console.log(JSON.stringify(report));
  } catch (error) {
    console.error('Auth rollout check failed:', error.code || error.name);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
