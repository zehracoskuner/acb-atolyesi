import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: String,
  user: { type: mongoose.Schema.Types.ObjectId, required: true },
  kind: { type: String, enum: ['chapters', 'work', 'chapter', 'log', 'workshop'], required: true },
  target: { type: mongoose.Schema.Types.ObjectId, required: true },
  enabled: { type: Boolean, required: true },
});
schema.index({ kind: 1, target: 1 });
schema.index({ user: 1 });

export default mongoose.model('NotificationPreference', schema);
