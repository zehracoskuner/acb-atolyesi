import mongoose from 'mongoose';

const { Schema } = mongoose;
const extension = new Schema({
  previousTarget: Number, target: Number,
  by: { type: Schema.Types.ObjectId, ref: 'User' }, at: Date, reason: String,
}, { _id: false });

export default mongoose.model('LiveWritingBetaPolicy', new Schema({
  _id: String, target: Number, revision: Number, serial: Number, history: [extension],
}, { versionKey: false }));
