import { apiGet, apiPost } from "./api";
import { plainTextHtml } from "./chapterClipboard";
import { cleanHtml } from "./sanitize";
import { visibleWordCount } from "./readingTime";
import { emptyRecommendations } from "../../../shared/exerciseRecommendations";

const endpoint = "/mobile/tools/exercise";
const legacyHtml = /<(?:p|div|br|h[1-3]|ul|ol|li|blockquote|span|strong|b|i|em|u|s|strike|del)(?:\s|\/?>)/i;
const prefix = userId => `acb:exercise:v1:${encodeURIComponent(userId)}:`;
export const attemptStorageKey = (userId, writer) => prefix(userId) + writer;
export const exerciseIdOf = attempt => attempt.category.slice("atelier-".length);

export function attemptHtml(attempt) {
  const { content } = attempt.data;
  return (attempt.exercise?.richText ?? legacyHtml.test(content)) ? cleanHtml(content) : plainTextHtml(content);
}

export function localAttempts(storage, userId) {
  const items = [];
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index);
    if (!key?.startsWith(prefix(userId)) || key.includes(":backup:") || key.endsWith(":seen")) continue;
    try {
      const raw = storage.getItem(key);
      const local = JSON.parse(raw);
      if (local?.userId !== userId || typeof local.draftId !== "string" || typeof local.category !== "string" ||
          typeof local.data?.title !== "string" || typeof local.data.content !== "string") continue;
      items.push({ key, raw, local, recordId: local.recordId, title: local.data.title, category: local.category,
        editedAt: local.editedAt, completedAt: local.exercise?.completedAt, elapsedMs: local.exercise?.elapsedMs,
        words: local.words ?? visibleWordCount(attemptHtml(local)) });
    } catch { /* Keep unreadable data in storage. */ }
  }
  return items;
}

export function readEncounters(storage, userId) {
  try {
    const value = JSON.parse(storage.getItem(prefix(userId) + ":seen"));
    return Array.isArray(value?.seen) && Array.isArray(value.suggested) && value.rounds ? value : emptyRecommendations;
  } catch { return emptyRecommendations; }
}

export function saveEncounters(storage, userId, history) {
  storage.setItem(prefix(userId) + ":seen", JSON.stringify(history));
}

export async function fetchAttempts(ownerId, signal) {
  const items = [];
  let before;
  do {
    const query = new URLSearchParams({ ownerId, ...(before && { before }) });
    const page = await apiGet(`${endpoint}?${query}`, { signal });
    if (!Array.isArray(page.items)) throw new Error("Sunucu çalışma listesini döndürmedi.");
    items.push(...page.items);
    before = page.nextBefore;
  } while (before);
  return items;
}

export async function readAttempt(ownerId, row) {
  const query = new URLSearchParams({ ownerId, category: row.category });
  const { saved } = await apiGet(`${endpoint}/${row.recordId}?${query}`, { timeoutMs: 12000 });
  if (saved?.recordId !== row.recordId || saved.category !== row.category || !saved.version || typeof saved.data?.content !== "string") {
    throw new Error("Çalışma açılırken geçerli bir kayıt alınamadı.");
  }
  return saved;
}

export async function syncAttempt(attempt) {
  const { userId: ownerId, draftId, recordId, version: expectedVersion, category, data, exercise } = attempt;
  const { saved } = await apiPost(endpoint, { ownerId, draftId, recordId, expectedVersion, category, data, exercise }, { timeoutMs: 15000 });
  if (!saved?.recordId || (recordId && saved.recordId !== recordId) || saved.category !== category || !saved.version) {
    throw new Error("Sunucu kaydı doğrulanamadı.");
  }
  return saved;
}

export async function transferAttemptNote(ownerId, draftId, title, html) {
  const { saved } = await apiPost("/mobile/tools/personal", { ownerId, draftId: `atelier-copy-${draftId}`,
    data: { title, content: html } }, { timeoutMs: 15000 });
  if (!saved?.recordId || !saved.version) throw new Error("Not kaydı doğrulanamadı.");
  return saved.recordId;
}
