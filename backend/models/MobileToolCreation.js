import mongoose from 'mongoose';

const schema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  user: { type: mongoose.Schema.Types.ObjectId, required: true, index: true },
}, { versionKey: false });

// The receipt holds no user content and survives deletion of the created record.
export default mongoose.model('MobileToolCreation', schema);
