// backend/models/Chapter.js
import mongoose from "mongoose";
import { notifyNewChapter } from '../services/activityNotifications.js';
import { chapterMediaSchema } from "./chapterMediaSchema.js";
import { matureFilter } from "../services/matureAccess.js";
import Work from "./Work.js";
import { databaseNow } from "../services/databaseClock.js";
import { CHAPTER_PLAN_MAX_LENGTH } from "../../shared/chapterPlan.js";

const chapterSchema = new mongoose.Schema(
  {
    developmentWordHighWater: { type: Number, default: null },
    firstPublishedAt: Date,
    lastPublicRevisionAt: Date,
    publicationDateEstimated: { type: Boolean, default: false },
    revision: { type: Number, default: 0 },
    // Reader-facing title/content stay unchanged while the owner edits privately.
    draftContent: {
      type: new mongoose.Schema({ title: String, content: String, media: { type: [chapterMediaSchema], default: undefined } }, { _id: false }),
      select: false,
    },
    hasUnpublishedChanges: { type: Boolean, default: false },
    // Immutable author-confirmed submission; later autosaves never alter it.
    reviewSubmission: {
      type: new mongoose.Schema({ title: String, content: String, media: [chapterMediaSchema], revision: Number }, { _id: false }),
      select: false,
    },
    reviewStatus: { type: String, enum: ['pending_review', 'rejected', ''], default: '' },
    media: { type: [chapterMediaSchema], default: [] },
    publishedRevision: Number,
    moderationHold: { type: Boolean, default: false },
    reviewHistory: [{ revision: Number, by: mongoose.Schema.Types.ObjectId, at: Date, action: String, reason: String }],
    moderationCase: { type: mongoose.Schema.Types.ObjectId, ref: 'ContentCase' },
    savedAt: { type: Date, default: null },
    work: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Work",
      required: true,
    },

    title: {
      type: String,
      required: true,
      trim: true,
    },

    content: {
      type: String,
      default: "",
    },

    plotPlan: { type: String, select: false, maxlength: CHAPTER_PLAN_MAX_LENGTH },

    order: {
      type: Number,
      default: 1,
    },

    // draft          → taslak
    // published      → yayında
    // pending_review → AI şüpheli buldu, admin onayı bekliyor
    // rejected       → admin reddetti
    status: {
      type: String,
      enum: ["draft", "published", "pending_review", "rejected"],
      default: "draft",
    },

    // AI veya admin tarafından yazılan red/uyarı notu
    reviewNote: {
      type: String,
      default: "",
    },

    // Hangi admin inceledi
    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    reviewedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    optimisticConcurrency: true,
  }
);

// pending_review kuyruğunu hızlı çekmek için index
chapterSchema.index({ status: 1, createdAt: -1 });
chapterSchema.index({ reviewStatus: 1, createdAt: -1 });
chapterSchema.index({ work: 1, savedAt: -1 });
chapterSchema.index({ status: 1, firstPublishedAt: -1, _id: -1 });

chapterSchema.post('init', function (chapter) {
  chapter.$locals.previouslyPublished = chapter.status === 'published';
});

chapterSchema.pre("save", async function () {
  this.$locals.announcePublication = this.status === 'published' && !this.firstPublishedAt && !this.$locals.previouslyPublished;
  if (!this.firstPublishedAt && this.$locals.previouslyPublished) {
    // Legacy publication time is unknown. Preserve its recorded date instead
    // of promoting an edit (or unpublish/republish) to a new announcement.
    this.firstPublishedAt = this.createdAt;
    this.publicationDateEstimated = true;
  } else if (this.status === "published" && !this.firstPublishedAt) {
    this.firstPublishedAt = await databaseNow();
    this.publicationDateEstimated = false;
  }
});
chapterSchema.post("save", async function (chapter) {
  if (chapter.status !== "published" || !chapter.firstPublishedAt) return;
  await Work.updateOne({ _id: chapter.work }, {
    $min: { firstPublishedAt: chapter.firstPublishedAt },
    $max: { lastPublishedChapterAt: chapter.firstPublishedAt },
  }, { session: chapter.$session(), timestamps: false });
  if (chapter.$locals.announcePublication) {
    chapter.$locals.announcePublication = false;
    const work = await Work.findById(chapter.work).session(chapter.$session());
    if (work) await notifyNewChapter({ _id: chapter._id, status: 'published' }, work, chapter.$session());
  }
});

chapterSchema.pre(/^(find|count|distinct)/, async function () {
  if (Object.keys(matureFilter()).length) {
    const ids = await Work.distinct("_id", matureFilter());
    this.and([{ work: { $in: ids } }]);
  }
});

const Chapter = mongoose.model("Chapter", chapterSchema);
export default Chapter;
