import Comment from '../models/Comment.js';
import InlineComment from '../models/InlineComment.js';
import LogComment from '../models/LogComment.js';

// Work, inline, and journal comments share the report targetType "comment".
export async function commentTarget(id) {
  return await Comment.findById(id) || await InlineComment.findById(id) || await LogComment.findById(id);
}
