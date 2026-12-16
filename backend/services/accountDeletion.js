import mongoose from "mongoose";
import { CHARACTER_ACCOUNT, humanAccounts } from "../config/accountTypes.js";
import AccountErasure from "../models/AccountErasure.js";
import AuthSession from "../models/AuthSession.js";
import AccountDeletionProof from "../models/AccountDeletionProof.js";
import { consumeDeletionProof } from "./accountDeletionProof.js";
import Beat from "../models/Beat.js";
import Chapter from "../models/Chapter.js";
import ChapterLike from "../models/ChapterLike.js";
import Character from "../models/Character.js";
import {
  CharacterAiJob, CharacterAnalystRecord, CharacterMemory,
} from "../models/CharacterAi.js";
import CharacterApplication from "../models/CharacterApplication.js";
import CharacterGuide from "../models/CharacterGuide.js";
import CharacterProfile from "../models/CharacterProfile.js";
import Comment from "../models/Comment.js";
import CommentLike from "../models/CommentLike.js";
import DevelopmentAnalysis from "../models/DevelopmentAnalysis.js";
import DevelopmentFingerprint from "../models/DevelopmentFingerprint.js";
import DevelopmentGate from "../models/DevelopmentGate.js";
import DevelopmentSample from "../models/DevelopmentSample.js";
import Drawing from "../models/Drawing.js";
import EmailChange from "../models/EmailChange.js";
import ExerciseDraft from "../models/ExerciseDraft.js";
import Feedback from "../models/Feedback.js";
import InlineComment from "../models/InlineComment.js";
import Library from "../models/Library.js";
import Likes from "../models/Likes.js";
import Log from "../models/Log.js";
import LogComment from "../models/LogComment.js";
import MentionCooldown from "../models/MentionCooldown.js";
import MobileToolCreation from "../models/MobileToolCreation.js";
import Note from "../models/Note.js";
import Notification from "../models/Notification.js";
import NotificationPreference from "../models/NotificationPreference.js";
import Plot from "../models/Plot.js";
import PushDelivery from "../models/PushDelivery.js";
import PushDevice from "../models/PushDevice.js";
import Quote from "../models/Quote.js";
import ReadingList from "../models/ReadingList.js";
import ReadingProgress from "../models/ReadingProgress.js";
import ReadingBookmark from '../models/ReadingBookmark.js';
import Relationship from "../models/Relationship.js";
import Subscription from "../models/Subscription.js";
import User from "../models/User.js";
import WebPushDelivery from "../models/WebPushDelivery.js";
import WebPushSubscription from "../models/WebPushSubscription.js";
import World from "../models/World.js";
import Work from "../models/Work.js";
import WorkNote from "../models/WorkNote.js";
import { eraseLiveWritingParticipation } from "./liveWritingParticipation.js";

// Use the ownership scope directly. Public reader filters can hide restricted
// works and unpublished chapters, which still have to be erased.
async function ids(Model, filter, session) {
  const rows = await Model.collection.find(filter, { session, projection: { _id: 1 } }).toArray();
  return rows.map(row => row._id);
}

async function eraseNotifications(people, works, chapters, logs, session) {
  const personal = { $or: [
    { recipient: people }, { work: works }, { chapter: chapters }, { log: logs },
  ] };
  // Preserve moderation decisions addressed to other users if only the staff
  // account that sent the notification is being erased.
  const decisions = ["report_update", "chapter_approved", "chapter_rejected", "comment_removed", "warning"];
  const filter = { $or: [personal, { sender: people, type: { $nin: decisions } }] };
  const notifications = { $in: await ids(Notification, filter, session) };
  const devices = { $in: await ids(PushDevice, { user: people }, session) };
  const subscriptions = { $in: await ids(WebPushSubscription, { user: people }, session) };
  await PushDelivery.deleteMany({ $or: [{ device: devices }, { notification: notifications }] }, { session });
  await WebPushDelivery.deleteMany({ $or: [{ subscription: subscriptions }, { notification: notifications }] }, { session });
  await PushDevice.deleteMany({ _id: devices }, { session });
  await WebPushSubscription.deleteMany({ _id: subscriptions }, { session });
  await Notification.deleteMany({ _id: notifications }, { session });
  await Notification.updateMany({ sender: people, type: { $in: decisions } }, { $unset: { sender: 1 } }, { session });
  await NotificationPreference.deleteMany({ $or: [
    { user: people }, { kind: { $in: ["chapters", "work"] }, target: works },
    { kind: "chapter", target: chapters }, { kind: "log", target: logs },
  ] }, { session });
}

async function eraseSocial(people, works, chapters, logs, session) {
  const authoredComments = { $in: await ids(Comment, { author: people }, session) };
  const mentions = { user: people };
  // Keep a redacted thread anchor so other users' replies are still readable.
  // Moderation evidence lives separately in Report and ContentCase.
  await Comment.updateMany({ _id: authoredComments }, {
    $set: { isDeleted: true, likes: [], likeCount: 0, mentions: [] },
    $unset: { content: 1, originalContent: 1, reviewNote: 1, deletedReason: 1 },
  }, { session });
  await Comment.updateMany({ likes: people }, [
    { $set: { likes: { $setDifference: ["$likes", people.$in] } } },
    { $set: { likeCount: { $size: "$likes" } } },
  ], { session, timestamps: false });
  for (const Model of [Comment, InlineComment, Log, LogComment]) {
    await Model.updateMany({ "mentions.user": people }, { $pull: { mentions } }, { session, timestamps: false });
  }

  await CommentLike.deleteMany({ $or: [{ user: people }, { comment: authoredComments }] }, { session });
  await ChapterLike.deleteMany({ $or: [{ user: people }, { work: works }, { chapter: chapters }] }, { session });
  const likedWorks = await Likes.distinct("work", { user: people, work: { $nin: works.$in } }).session(session);
  await Likes.deleteMany({ $or: [{ user: people }, { work: works }] }, { session });
  for (const work of likedWorks) {
    const count = await Likes.countDocuments({ work }).session(session);
    await Work.updateOne({ _id: work }, { $set: { likeCount: count } }, { session, timestamps: false });
  }
  await InlineComment.deleteMany({ author: people }, { session });
  await LogComment.deleteMany({ author: people }, { session });
  await LogComment.updateMany({ replyToAuthor: people }, { $unset: { replyToAuthor: 1 } }, { session, timestamps: false });
  await LogComment.updateMany({ likes: people }, { $pull: { likes: people } }, { session, timestamps: false });
  await Log.updateMany({ likes: people }, { $pull: { likes: people } }, { session, timestamps: false });
  await Log.updateMany({ relatedWork: works }, { $unset: { relatedWork: 1 } }, { session, timestamps: false });
  await Log.deleteMany({ _id: logs }, { session });
  await User.updateMany({
    $or: [{ followers: people }, { following: people }, { blockedCharacters: people },
      { library: works }, { matureAcknowledgements: works }],
  }, {
    $pull: { followers: people, following: people, blockedCharacters: people,
      library: works, matureAcknowledgements: works },
  }, { session, timestamps: false });
}

export async function eraseAccount(id, approval) {
  const user = new mongoose.Types.ObjectId(id);
  await Promise.all([AccountErasure.init(), AccountDeletionProof.init()]);
  return mongoose.connection.transaction(async session => {
    const account = await User.findOne({ _id: user, ...humanAccounts }).session(session).select('_id email sifreHash');
    if (!account) return !approval && Boolean(await AccountErasure.exists({ _id: user }).session(session));
    if (approval && !await consumeDeletionProof(account, approval.sessionHash, approval.grant, session)) return false;
    await User.deleteOne({ _id: user, ...humanAccounts }, { session });

    const works = { $in: await ids(Work, { user }, session) };
    const chapters = { $in: await ids(Chapter, { work: works }, session) };
    const scope = { $or: [{ author: user }, { work: works }] };
    const profiles = await CharacterProfile.find(scope).session(session).select("user").lean();
    const profileIds = { $in: profiles.map(profile => profile._id) };
    const characterUsers = { _id: { $in: profiles.map(profile => profile.user) }, accountType: CHARACTER_ACCOUNT };
    const people = { $in: [user, ...await ids(User, characterUsers, session)] };
    const accountKeys = people.$in.map(String).join("|");
    const logs = { $in: await ids(Log, { author: people }, session) };
    const characters = { $in: await ids(Character, { $or: [{ user: people }, { work: works }] }, session) };

    await User.deleteMany(characterUsers, { session });
    await eraseNotifications(people, works, chapters, logs, session);
    await eraseSocial(people, works, chapters, logs, session);
    await eraseLiveWritingParticipation(people, session);

    // Older releases stored immutable copies separately. Some databases still
    // have that retired collection, including versions of individually removed chapters.
    if (works.$in.length) {
      await mongoose.connection.db.collection("chapterversions").deleteMany({
        $or: [{ work: works }, { chapter: chapters }],
      }, { session });
    }
    for (const [Model, filter] of [
      [AuthSession, { user: people }], [EmailChange, { user: people }], [AccountDeletionProof, { _id: people }],
      [MentionCooldown, { _id: new RegExp(`^(?:${accountKeys}):|:(?:${accountKeys})$`) }],
      [MobileToolCreation, { user: people }], [Feedback, { author: people }],
      [Note, { user: people }], [ExerciseDraft, { user: people }],
      [ReadingList, { owner: people }], [Quote, { user: people }],
      [ReadingProgress, { user: people }], [ReadingBookmark, { user: people }], [Library, { $or: [{ user: people }, { work: works }] }],
      [WorkNote, { workId: works }], [Beat, { workId: works }], [CharacterGuide, { _id: works }],
      [Relationship, { $or: [{ user: people }, { work: works }, { from: characters }, { to: characters }] }],
      [Character, { _id: characters }], [World, { work: works }], [Plot, { work: works }],
      [Drawing, { work: works }], [Chapter, { work: works }], [Work, { _id: works }],
      [DevelopmentAnalysis, { $or: [{ userId: people }, { workId: works }] }],
      [DevelopmentFingerprint, { workId: works }], [DevelopmentSample, { workId: works }],
      [DevelopmentGate, { _id: people }],
      [CharacterApplication, scope], [CharacterProfile, { _id: profileIds }],
      [CharacterMemory, { profile: profileIds }], [CharacterAnalystRecord, { profile: profileIds }],
      [CharacterAiJob, { profile: profileIds }],
    ]) {
      await Model.deleteMany(filter, { session });
    }
    // Keep other users' reading history, quote snapshots and list entries as
    // before; their APIs already handle a work that no longer exists.
    await Note.updateMany({ workId: works }, { $unset: { workId: 1 } }, { session, timestamps: false });
    await Subscription.deleteMany({ author: people, source: "admin_grant" }, { session });
    await Subscription.updateMany({ author: people, source: "paid", status: { $in: ["active", "pending"] } },
      { $set: { status: "canceled" } }, { session });

    // Provider assets stay intact: legacy URLs, shared content and moderation
    // evidence may reference the same object outside the uploader's account.
    await AccountErasure.create([{ _id: user, completedAt: new Date() }], { session });
    return true;
  }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }, readPreference: "primary" });
}
