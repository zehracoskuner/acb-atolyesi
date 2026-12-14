import { parseDocument } from 'htmlparser2';
import { normalizeQuote, quoteBlockText } from '../../shared/quoteSource.js';
import { QUOTE_POLICY } from '../config/reader.js';
import Chapter from '../models/Chapter.js';
import Work from '../models/Work.js';
import { readerPayload } from './readerContent.js';
import { serializeWorkAuthor } from './publicWork.js';

const rawText = block => quoteBlockText(parseDocument(block.html));
const chapterFilter = { status: 'published' };
export const quotePoint = point => point && Number.isSafeInteger(point.index) && point.index >= 0 &&
  Number.isSafeInteger(point.offset) && point.offset >= 0 && typeof point.blockId === 'string' && /^[a-f\d]{64}$/.test(point.blockId) &&
  typeof point.paragraphId === 'string' && /^[a-f\d]{32}$/.test(point.paragraphId);
export const quoteWorkAllowed = (work, user) => !!work && (!work.contentWarning ||
  user.matureAcknowledgements?.some(id => String(id) === String(work._id)));

export function sourceRange(payload, start, end) {
  const { blocks } = payload;
  const position = point => blocks.findIndex(block => block.index === point.index && block.id === point.blockId && block.paragraphId === point.paragraphId);
  const first = position(start), last = position(end);
  if (first < 0 || last < first || last - first > QUOTE_POLICY.max) return null;
  const firstText = rawText(blocks[first]), lastText = last === first ? firstText : rawText(blocks[last]);
  if (start.offset > firstText.length || end.offset > lastText.length || (first === last && end.offset <= start.offset)) return null;
  const text = normalizeQuote(blocks.slice(first, last + 1).map((block, index) => {
    const value = index === 0 ? firstText : index === last - first ? lastText : rawText(block);
    return value.slice(index === 0 ? start.offset : 0, index === last - first ? end.offset : value.length);
  }).join('\n'));
  const wholeChapter = !normalizeQuote(blocks.slice(0, first).map(rawText).join(' ') + firstText.slice(0, start.offset)) &&
    !normalizeQuote(lastText.slice(end.offset) + blocks.slice(last + 1).map(rawText).join(' '));
  return { text, wholeChapter };
}

export const quoteWorkFields = 'title user isAnonymous universe.genres publishedChapterIds contentWarning';
export async function visibleQuotes(quotes, user, own) {
  const works = await Work.find({ _id: { $in: quotes.map(item => item.work) }, status: 'published' })
    .select(quoteWorkFields).populate('user', 'kullaniciAdi username').lean();
  const eligible = new Map(works.filter(work => quoteWorkAllowed(work, user)).map(work => [String(work._id), work]));
  const publishedIds = new Set(works.flatMap(work => eligible.has(String(work._id)) ? work.publishedChapterIds.map(String) : []));
  const sourceIds = quotes.flatMap(quote => quote.source && publishedIds.has(String(quote.source.chapter)) ? [quote.source.chapter] : []);
  const sourceChapters = new Map((await Chapter.find({ ...chapterFilter, _id: { $in: sourceIds } }).select('work title order').lean())
    .map(chapter => [String(chapter._id), chapter]));
  const pending = new Map();
  for (const item of quotes) if (!item.source && eligible.has(String(item.work))) {
    const key = String(item.work);
    if (!pending.has(key)) pending.set(key, []);
    pending.get(key).push(item);
  }
  const matched = new Map();
  if (pending.size) {
    const ids = [...pending.keys()].flatMap(id => eligible.get(id).publishedChapterIds);
    for await (const chapter of Chapter.find({ ...chapterFilter, _id: { $in: ids } }).select('work content title order').lean().cursor()) {
      const candidates = pending.get(String(chapter.work));
      if (!candidates?.length || !eligible.get(String(chapter.work)).publishedChapterIds.some(id => String(id) === String(chapter._id))) continue;
      const { blocks } = readerPayload(chapter);
      const current = normalizeQuote(blocks.map(rawText).join(' '));
      pending.set(String(chapter.work), candidates.filter(item => {
        const text = typeof item.text === 'string' && normalizeQuote(item.text);
        if (!text || !current.includes(text)) return true;
        matched.set(String(item._id), { text, title: chapter.title });
        return false;
      }));
      if ([...pending.values()].every(items => !items.length)) break;
    }
  }
  return quotes.flatMap(item => {
    const work = eligible.get(String(item.work));
    const chapter = item.source && sourceChapters.get(String(item.source.chapter));
    const sourceVisible = !!(work && chapter && String(chapter.work) === String(work._id) && work.publishedChapterIds.some(id => String(id) === String(chapter._id)));
    const legacy = matched.get(String(item._id));
    const { _id, genre, tags, createdAt, savedAt } = item;
    const base = { _id, genre, tags, createdAt, savedAt };
    if (!sourceVisible && !legacy) return own ? [{ _id, createdAt, savedAt, sourceStatus: work && !item.source ? 'unverified' : 'unavailable' }] : [];
    const identity = { work: work._id, workTitle: work.title, authorName: serializeWorkAuthor(work)?.kullaniciAdi || 'Anonim yazar' };
    return sourceVisible ? [{ ...base, ...identity, text: item.text, source: item.source, chapterTitle: chapter.title, sourceStatus: 'verified' }]
      : [{ ...base, ...identity, ...legacy, chapterTitle: legacy.title, sourceStatus: 'matched' }];
  });
}
