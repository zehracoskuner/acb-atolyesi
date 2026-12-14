import mongoose from 'mongoose';

const readingBookmark = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  id: { type: String, required: true },
  workId: { type: mongoose.Schema.Types.ObjectId, ref: 'Work', required: true },
  chapterId: { type: mongoose.Schema.Types.ObjectId, ref: 'Chapter', required: true },
  chapterTitle: String, workTitle: String, coverImage: String, order: Number,
  color: String, note: String, version: String, paragraphId: String, location: mongoose.Schema.Types.Mixed,
  createdAt: Number, changedAt: { type: Number, required: true }, deleted: { type: Boolean, default: false },
});
readingBookmark.index({ user: 1, id: 1 }, { unique: true });

export default mongoose.model('ReadingBookmark', readingBookmark);
