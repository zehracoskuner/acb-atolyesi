import { Heart, Reply } from "lucide-react";
import { useLike } from "../hooks/useLike";
import { useMembership } from "../lib/membershipContext";
import { timeAgo } from "./feed/feedPresentation";
import LogContent from "./LogContent";
import LogReplyMention from "./LogReplyMention";
import "../styles/LogReplies.css";

export default function LogCommentRow({ logId, logAuthorId, comment, parent, isReply, posting, onReply, onUpdated, onDeleted }) {
  const { user, requireMember } = useMembership();
  const userId = user?._id || user?.id;
  const isOwn = Boolean(userId && String(comment.author?._id) === String(userId));
  const canDelete = isOwn || Boolean(userId && String(logAuthorId) === String(userId));
  const name = comment.author?.displayName || comment.author?.kullaniciAdi || "Yazar";
  const endpoint = `/logs/${logId}/comments/${comment._id}`;
  const { liked, likeCount, busy, error, toggle } = useLike({
    path: `${endpoint}/like`, initialLiked: comment.likedByMe, initialCount: comment.likeCount,
  });
  const likeLabel = liked ? "Yorum beğenisini kaldır" : "Yorumu beğen";

  return (
    <div className={`log-comment-item${isReply ? " is-reply" : ""}`}>
      <span className="log-comment-avatar" aria-hidden="true">
        {comment.author?.avatarUrl ? <img src={comment.author.avatarUrl} alt="" loading="lazy" /> : name[0].toLocaleUpperCase("tr-TR")}
      </span>
      <div className="log-comment-body">
        <LogContent
          content={comment.content}
          mentions={comment.mentions}
          endpoint={endpoint}
          className="log-comment-text"
          canEdit={isOwn}
          canDelete={canDelete}
          comment={comment}
          heading={<div className="log-comment-header">
            <span className="log-comment-author">{name}</span>
            {comment.createdAt && <time className="log-comment-time" dateTime={comment.createdAt}>{timeAgo(comment.createdAt)}</time>}
          </div>}
          onUpdated={onUpdated}
          onDeleted={onDeleted}
        >
          <LogReplyMention comment={comment} parent={parent} />
        </LogContent>
        <div className="log-comment-reactions">
          <button type="button" className="log-comment-icon" aria-label={likeLabel} title={likeLabel}
            aria-description={likeCount > 0 ? `${likeCount} beğeni` : undefined} aria-pressed={liked} disabled={busy}
            onClick={() => { if (requireMember()) void toggle(); }}>
            <Heart size={16} strokeWidth={1.65} fill={liked ? "currentColor" : "none"} aria-hidden="true" />
            {likeCount > 0 && <span aria-hidden="true">{likeCount}</span>}
          </button>
          <button type="button" className="log-comment-icon" aria-label="Yanıt ver" title="Yanıt ver" disabled={posting}
            onClick={() => { if (requireMember()) onReply(comment); }}>
            <Reply size={17} strokeWidth={1.65} aria-hidden="true" />
          </button>
        </div>
        {error && <p className="log-content-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}
