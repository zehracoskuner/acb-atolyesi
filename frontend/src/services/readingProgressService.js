import { apiDelete } from "../lib/api";
import { getSession } from "../lib/session";
import { API_BASE } from "../lib/apiBase";
// Legacy unscoped records cannot safely be attributed to an account.
const storageKey = user => `acb_reading_progress:${user?._id || user?.id || "guest"}`;
function all(user) { try { return JSON.parse(localStorage.getItem(storageKey(user)) || "{}"); } catch { return {}; } }
function save(user, storyId, data) { try { const entries = all(user); if (data) entries[storyId] = data; else delete entries[storyId]; localStorage.setItem(storageKey(user), JSON.stringify(entries)); } catch { /* Storage may be unavailable. */ } }
async function apiFetch(path, opts = {}) {
  const res = await fetch(`${API_BASE}${path}`, { ...opts, credentials: "include", cache: "no-store", headers: { "Content-Type": "application/json" }, keepalive: opts.method === "POST" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
const queues = new Map();
const progressKey = (user, storyId) => `${storageKey(user)}:${storyId}`;
const isCurrentUser = user => storageKey(getSession().user) === storageKey(user);
const cleared = (remote, local) => !remote?.found && Number.isFinite(remote?.clearedAt) && local.savedAt <= remote.clearedAt;
const remoteTime = remote => remote.savedAt || Date.parse(remote.updatedAt);
const sameSnapshot = (first, second) => first?.savedAt === second?.savedAt &&
  first?.chapterId === second?.chapterId && first?.scrollPosition === second?.scrollPosition;
function discardSnapshot(user, storyId, snapshot) {
  if (sameSnapshot(all(user)[storyId], snapshot)) save(user, storyId, null);
}
async function enqueue(user, storyId, write) {
  const key = progressKey(user, storyId);
  const pending = (queues.get(key) || Promise.resolve()).catch(() => {}).then(write);
  queues.set(key, pending);
  try { await pending; }
  finally { if (queues.get(key) === pending) queues.delete(key); }
}
export async function trackReadingProgress(storyId, chapterId, chapterNumber, chapterTitle, scrollPosition, currentUser, savedAt = Date.now()) {
  if (!storyId || !chapterId || !Number.isFinite(scrollPosition)) return;
  const data = { chapterId: String(chapterId), chapterNumber, chapterTitle, scrollPosition: Math.min(100, Math.max(0, scrollPosition)), savedAt };
  save(currentUser, storyId, data);
  if (!currentUser) return;
  try {
    await enqueue(currentUser, storyId, async () => {
      if (!isCurrentUser(currentUser)) return;
      const receipt = await apiFetch("/reading-progress", { method: "POST", body: JSON.stringify({ storyId, ...data }) });
      if (receipt.ok !== true) throw new Error("Okuma konumu doğrulanamadı.");
      if (receipt.stale) discardSnapshot(currentUser, storyId, data);
      else {
        const latest = all(currentUser)[storyId];
        if (sameSnapshot(latest, data)) save(currentUser, storyId, { ...latest, synced: true });
      }
    });
  } catch { /* The account-scoped local copy remains available. */ }
}
export async function getProgressForStory(storyId, currentUser) {
  if (!currentUser) return all(currentUser)[storyId] || null;
  try {
    const remote = await apiFetch(`/reading-progress/${storyId}`);
    const local = all(currentUser)[storyId];
    if (local && cleared(remote, local)) discardSnapshot(currentUser, storyId, local);
    else if (local && !local.synced && (!remote?.found || local.savedAt > remoteTime(remote))) return local;
    return remote?.found ? remote : null;
  } catch { return all(currentUser)[storyId] || null; }
}
export async function syncLocalProgressToServer() {
  const user = getSession().user;
  if (!user) return;
  // Do not transfer guest or another account's progress into this account.
  await Promise.all(Object.entries(all(user)).filter(([, item]) => !item.synced).map(async ([storyId, item]) => {
    try {
      const remote = await apiFetch(`/reading-progress/${storyId}`);
      if (cleared(remote, item) || (remote.found && remoteTime(remote) >= item.savedAt)) {
        discardSnapshot(user, storyId, item);
        return;
      }
      // Reading may have continued while the server response was in flight.
      if (!sameSnapshot(all(user)[storyId], item)) return;
      await trackReadingProgress(storyId, item.chapterId, item.chapterNumber, item.chapterTitle, item.scrollPosition, user, item.savedAt);
    } catch { /* Retry on the next authenticated session. */ }
  }));
}
export async function clearProgressForStory(workId, user) {
  if (!user) { save(user, workId, null); return; }
  const snapshot = all(user)[workId];
  await enqueue(user, workId, async () => {
    if (!isCurrentUser(user)) throw new Error("Oturum değişti. Okuma kaydını yeniden aç.");
    const receipt = await apiDelete(`/reading-progress/${workId}`);
    if (receipt.ok !== true) throw new Error("Okuma kaydının silindiği doğrulanamadı.");
    discardSnapshot(user, workId, snapshot);
  });
}
export async function getMyReadingProgress() { return apiFetch("/reading-progress"); }

// A position is meaningful only for its saved chapter within this work's list.
export function resolveReadingResume(chapters, saved, { chapterId, restart = false } = {}) {
  const savedIndex = chapters.findIndex(ch => String(ch._id) === String(saved?.chapterId));
  const requestedIndex = chapterId ? chapters.findIndex(ch => String(ch._id) === String(chapterId)) : -1;
  if (chapterId && requestedIndex < 0) throw new Error("İstediğin bölüm bulunamadı veya artık yayında değil.");
  const index = chapterId ? requestedIndex : restart ? 0 : Math.max(0, savedIndex);
  const resume = !restart && savedIndex >= 0 && savedIndex === index;
  return { index, scrollPosition: resume ? Math.min(100, Math.max(0, Number(saved.scrollPosition) || 0)) : 0, resume };
}
