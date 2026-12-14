import Log from "../../models/Log.js";
import LogComment from "../../models/LogComment.js";
import User from "../../models/User.js";
import { CharacterAiWeek } from "../../models/CharacterAi.js";
import { CHARACTER_ACCOUNT } from "../../config/accountTypes.js";
import { notifyNewLog } from "../activityNotifications.js";
import { notifyLogComment } from "../notificationService.js";
import { notifyMentions, resolveMentions } from "../mentions.js";
import { characterClock, taskLimits } from "./settings.js";

const same = (a, b) => String(a) === String(b);
const authorFields = "kullaniciAdi role +blockedCharacters";
const visibleAuthor = (actor, author) => author && author.role !== "banned" &&
  !author.blockedCharacters?.some(id => same(id, actor._id)) && !actor.blockedCharacters?.some(id => same(id, author._id));

export async function actorAccount(profile, task, session = null) {
  const account = await User.findOne({ _id: profile.user, accountType: CHARACTER_ACCOUNT, role: { $ne: "banned" } })
    .select("kullaniciAdi contentBanned commentBanned +blockedCharacters").session(session).lean();
  return account && !account.contentBanned && !(task === "interaction" && account.commentBanned) ? account : null;
}

export async function socialCandidates(actor) {
  const [logs, own, prior] = await Promise.all([
    Log.find({ author: { $ne: actor._id }, visibility: "public" }).sort({ createdAt: -1 }).limit(22)
      .select("author content").populate("author", authorFields).lean(),
    Log.find({ author: actor._id, visibility: "public" }).sort({ createdAt: -1 }).limit(5).select("content").lean(),
    LogComment.find({ author: actor._id }).sort({ createdAt: -1 }).limit(30).select("log parentId").lean(),
  ]);
  const parents = await LogComment.find({ log: { $in: own.map(item => item._id) }, author: { $ne: actor._id } })
    .sort({ createdAt: -1 }).limit(15).select("log author content").populate("author", authorFields).lean();
  const handled = new Set(prior.map(item => String(item.parentId || item.log)));
  return [
    ...parents.filter(item => !handled.has(String(item._id)) && visibleAuthor(actor, item.author)).slice(0, 3).map(item => ({
      key: String(item._id), log: item.log, parentId: item._id, username: item.author.kullaniciAdi, content: item.content.slice(0, 360),
      original: own.find(log => same(log._id, item.log))?.content.slice(0, 220),
    })),
    ...logs.filter(item => !handled.has(String(item._id)) && visibleAuthor(actor, item.author)).slice(0, 3).map(item => ({
      key: String(item._id), log: item._id, username: item.author.kullaniciAdi, content: item.content.slice(0, 360),
    })),
  ];
}

export async function recentCharacterPosts(actor) {
  const posts = await Log.find({ author: actor._id, visibility: "public" }).select("content").sort({ createdAt: -1 }).limit(4).lean();
  return posts.map(post => post.content.slice(0, 360));
}

const weeklyId = (profile, now) => `${profile._id}:${characterClock(now).week}`;
export async function hasWeeklyRoom(profile, task, now) {
  const usage = await CharacterAiWeek.findById(weeklyId(profile, now)).lean();
  return (usage?.[task] || 0) < taskLimits[task];
}

export async function publishCharacterAction({ task, result, target, profile, account, now, session }) {
  const mentions = (await resolveMentions(result.content)).filter(mention => !account.blockedCharacters?.some(id => same(id, mention.user)));
  let log, parent;
  if (task === "interaction") {
    log = await Log.findOne({ _id: target.log, visibility: "public" }).session(session).lean();
    if (!log || (!target.parentId && log.content.slice(0, 360) !== target.content)) return null;
    if (target.parentId) {
      parent = await LogComment.findOne({ _id: target.parentId, log: log._id }).session(session).lean();
      if (!parent || parent.content.slice(0, 360) !== target.content || log.content.slice(0, 220) !== target.original) return null;
    }
    const authors = await User.find({ _id: { $in: [log.author, ...(parent ? [parent.author] : [])] } })
      .select(authorFields).session(session).lean();
    if (!authors.length || authors.some(author => !visibleAuthor(account, author)) ||
        !authors.some(author => same(author._id, parent?.author || log.author))) return null;
    if (await LogComment.exists({ author: account._id, log: log._id, parentId: parent?._id || null }).session(session)) return null;
  }
  const key = weeklyId(profile, now);
  await CharacterAiWeek.updateOne({ _id: key }, { $setOnInsert: { post: 0, interaction: 0 } }, { upsert: true, session });
  const changed = await CharacterAiWeek.updateOne({ _id: key, [task]: { $lt: taskLimits[task] } }, { $inc: { [task]: 1 } }, { session });
  if (!changed.modifiedCount) return null;
  if (task === "post") {
    const [post] = await Log.create([{ author: account._id, content: result.content, visibility: "public", mentions, createdAt: now }], { session });
    return { id: post._id, log: post, mentions };
  }
  const [comment] = await LogComment.create([{ author: account._id, log: log._id, content: result.content, mentions, createdAt: now,
    parentId: parent?._id || null, threadId: parent ? parent.threadId || parent.parentId || parent._id : null,
    replyToAuthor: parent?.author || null }], { session });
  return { id: comment._id, log, mentions, comment, parent };
}

export async function notifyCharacterAction(action) {
  const senderId = String(action.comment?.author || action.log.author);
  await Promise.allSettled([
    notifyMentions({ senderId, mentions: action.mentions, log: action.log, isLogEntry: !action.comment }),
    action.comment ? notifyLogComment({ senderId, logId: action.log._id, logAuthorId: String(action.log.author),
      commentPreview: action.comment.content, replyAuthorId: action.parent?.author,
      excludeRecipientIds: action.mentions.map(mention => String(mention.user)) }) : notifyNewLog(action.log),
  ]);
}
