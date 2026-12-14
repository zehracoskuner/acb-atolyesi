// backend/models/Note.js
import mongoose from "mongoose";

const NoteSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "User", index: true, required: true },
    title: { type: String, default: "(Basliksiz Not)", trim: true },
    content: { type: String, default: "" },
    mobileRichContent: { html: String, plain: String },
    workId: { type: mongoose.Schema.Types.ObjectId, ref: "Work", default: null },
    liveWritingSource: {
      event: { type: mongoose.Schema.Types.ObjectId, ref: "LiveWritingEvent" },
      submission: { type: mongoose.Schema.Types.ObjectId, ref: "LiveWritingText" },
      recoveryKey: String,
      technical: Boolean,
    },
  },
  { timestamps: true }
);
NoteSchema.index({ user: 1, "liveWritingSource.submission": 1 }, {
  unique: true, partialFilterExpression: { "liveWritingSource.submission": { $type: "objectId" } },
});
NoteSchema.index({ user: 1, "liveWritingSource.event": 1, "liveWritingSource.recoveryKey": 1 }, {
  unique: true, partialFilterExpression: { "liveWritingSource.recoveryKey": { $type: "string" } },
});

const Note = mongoose.model("Note", NoteSchema);

export default Note;
