import { readPrivate, removePrivate, writePrivate } from './privateVault';
import { useEffect, useRef, useState, type SetStateAction } from 'react';

export type CommentDraft = { root: string; replies: Record<string, string>; reply?: { id: string; name: string };
  edit?: { id: string; original: string; text: string }; request?: { id: string; signature: string } };
const empty = (): CommentDraft => ({ root: '', replies: {} });
const writes = new Map<string, Promise<void>>();

function parse(value: string | null): CommentDraft {
  if (!value) return empty();
  const data = JSON.parse(value) as CommentDraft;
  if (typeof data.root !== 'string' || !data.replies || typeof data.replies !== 'object') return empty();
  const replies = Object.fromEntries(Object.entries(data.replies).filter(([, text]) => typeof text === 'string'));
  const reply = typeof data.reply?.id === 'string' && typeof data.reply.name === 'string' ? data.reply : undefined;
  const edit = typeof data.edit?.id === 'string' && typeof data.edit.original === 'string' && typeof data.edit.text === 'string' ? data.edit : undefined;
  const request = typeof data.request?.id === 'string' && typeof data.request.signature === 'string' ? data.request : undefined;
  return { root: data.root, replies, reply, edit, request };
}

export function useCommentDraft(key: string, enabled: boolean, label = 'Yorum') {
  const account = key.split(':')[1]!;
  const current = useRef<CommentDraft>(empty());
  const [draft, render] = useState(current.current);
  const [readyKey, setReadyKey] = useState('');
  const [error, setError] = useState<Error | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    setError(null);
    async function load() {
      try {
        if (enabled) await writes.get(key)?.catch(() => {});
        const value = enabled ? parse(await readPrivate(account, key)) : empty();
        if (active) { current.current = value; render(value); }
      } catch {
        if (active) setError(new Error(`${label} taslağı açılamadı.`));
      } finally { if (active) setReadyKey(key); }
    }
    void load();
    return () => { active = false; mounted.current = false; };
  }, [account, enabled, key, label]);

  function update(next: SetStateAction<CommentDraft>) {
    if (!enabled || readyKey !== key) return;
    const value = typeof next === 'function' ? next(current.current) : next;
    current.current = value;
    if (mounted.current) render(value);
    const task = (writes.get(key) || Promise.resolve()).catch(() => {}).then(() =>
      value.root || value.edit || Object.values(value.replies).some(Boolean)
        ? writePrivate(account, key, JSON.stringify(value)) : removePrivate(account, [key]));
    writes.set(key, task);
    void task.then(() => { if (mounted.current && writes.get(key) === task) setError(null); }, () => {
      if (mounted.current && writes.get(key) === task) setError(new Error(`${label} taslağı cihaza kaydedilemedi.`));
    }).finally(() => { if (writes.get(key) === task) writes.delete(key); });
    return task;
  }
  const prepareRequest = async (signature: string) => {
    if (!enabled || readyKey !== key) throw new Error('Yorum taslağı henüz hazır değil.');
    const previous = current.current.request;
    const request = previous?.signature === signature ? previous : { signature, id: `${Date.now()}-${Math.random().toString(36).slice(2)}` };
    await update(value => ({ ...value, request }));
    return request.id;
  };
  return { draft, update, prepareRequest, ready: readyKey === key, error };
}
