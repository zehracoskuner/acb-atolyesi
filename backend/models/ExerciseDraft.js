import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  category: { type: String, required: true },
  title: { type: String, required: true },
  content: { type: String, default: '' },
  exercise: {
    type: new mongoose.Schema({
      duration: mongoose.Schema.Types.Mixed,
      timer: mongoose.Schema.Types.Mixed,
      completedAt: Number,
      elapsedMs: Number,
      richText: Boolean,
      brief: { type: new mongoose.Schema({ title: String, prompt: String, constraints: String }, { _id: false }), default: undefined },
    }, { _id: false }),
    default: undefined,
  },
}, { timestamps: true });
schema.index({ user: 1, _id: -1 });

export default mongoose.model('ExerciseDraft', schema);
