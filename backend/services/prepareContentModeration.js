import Report from '../models/Report.js';
import ContentCase from '../models/ContentCase.js';
import ImageAsset from '../models/ImageAsset.js';
import VisualAccount from '../models/VisualAccount.js';
import Chapter from '../models/Chapter.js';

export const legacyModerationHoldFilter = { status: { $in: ['pending_review', 'rejected'] }, moderationHold: { $ne: true } };
export const isLegacyReportIndex = index => index.unique &&
  JSON.stringify(index.key) === JSON.stringify({ reporter: 1, targetType: 1, targetId: 1 });

export async function prepareContentModeration() {
  await Promise.all([Report.createIndexes(), ContentCase.init(), ImageAsset.init(), VisualAccount.init()]);
  await migrateLegacyModeration();
}

export async function migrateLegacyModeration() {
  // Replace only the known superseded index, after its replacement exists.
  const indexes = await Report.collection.indexes();
  const old = indexes.find(isLegacyReportIndex);
  if (old) {
    if (old.sparse || old.partialFilterExpression || old.collation) throw new Error("Unexpected legacy report index definition.");
    try { await Report.collection.dropIndex(old.name); }
    catch (error) { if (error.code !== 27) throw error; } // Another process may have completed the migration.
  }
  // Preserve legacy human/AI holds; never publish or delete any legacy content.
  await Chapter.updateMany(legacyModerationHoldFilter, { $set: { moderationHold: true } });
}
