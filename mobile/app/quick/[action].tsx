import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { api, ApiError } from '../../src/api';
import { MemberGate } from '../../src/components/MemberGate';
import { isQuickAction, type QuickAction } from '../../src/quickActions';
import { discardClearedPosition, lastReadingPosition, preferredReadingPosition, type RemoteReadingPosition } from '../../src/reading';
import { useSession } from '../../src/session';
import { listDrafts } from '../../src/storage';
import type { Progress } from '../../src/types';
import { Button, Empty, ErrorBox, Loading, Page, Title } from '../../src/ui';

function QuickTarget({ action, userId }: { action: QuickAction; userId: string }) {
  const [missing, setMissing] = useState(false), [error, setError] = useState<unknown>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    async function open() {
      if (action === 'new-note') {
        router.replace({ pathname: '/notes', params: { new: '1' } });
      } else if (action === 'resume-writing') {
        const newest = (await listDrafts(userId)).filter(draft => draft.workId && draft.chapterId)
          .sort((a, b) => b.editedAt - a.editedAt)[0];
        if (!active) return;
        if (newest) router.replace({ pathname: '/write/[id]', params: { id: newest.chapterId, workId: newest.workId } });
        else setMissing(true);
      } else {
        const local = await lastReadingPosition(userId);
        let fallback = local ?? null;
        let target: { storyId: string; chapterId: string } | null;
        try {
          if (local && !local.synced) {
            const remote = await api<RemoteReadingPosition>(`/reading-progress/${local.storyId}`);
            if (!remote.found && remote.clearedAt !== undefined) void discardClearedPosition(userId, local.storyId, remote.clearedAt).catch(() => {});
            fallback = preferredReadingPosition(local.storyId, local, remote);
          }
          const recent = (await api<{ items: Progress[] }>('/reading-progress')).items[0];
          const pending = fallback && !fallback.synced ? fallback : null;
          const time = recent?.clientSavedAt ?? Date.parse(recent?.updatedAt ?? '');
          target = recent && (!pending || time >= pending.savedAt)
            ? { storyId: recent.story._id, chapterId: recent.chapter._id } : pending;
        } catch (failure) {
          if (!(failure instanceof ApiError) || failure.status !== 0 || !fallback) throw failure;
          target = fallback;
        }
        if (!active) return;
        if (target) router.replace({ pathname: '/read/[workId]/[chapterId]', params: { workId: target.storyId, chapterId: target.chapterId, mode: 'resume' } });
        else setMissing(true);
      }
    }
    void open().catch(failure => { if (active) setError(failure); });
    return () => { active = false; };
  }, [action, userId, attempt]);
  const writing = action === 'resume-writing';
  return <Page>
    <Title>{writing ? 'Taslağıma dön' : action === 'new-note' ? 'Yeni not' : 'Kaldığım yerden oku'}</Title>
    {!missing && !error && <Loading/>}
    {missing && <Empty title={writing ? 'Bu cihazda bölüm taslağı yok.' : 'Henüz okuma kaydın yok.'}/>}
    <ErrorBox error={error} retry={() => { setError(null); setAttempt(value => value + 1); }}/>
    {(missing || !!error) && <Button secondary title={writing ? 'Yaz sekmesini aç' : 'Kütüphaneyi aç'} onPress={() => router.replace(writing ? '/studio' : '/library')}/>}
  </Page>;
}

export default function QuickActionRoute() {
  const { action } = useLocalSearchParams<{ action: string }>();
  const { user } = useSession();
  if (!isQuickAction(action)) return <Page><Empty title="Kısayol bulunamadı."/></Page>;
  return <MemberGate title="Kısayol" returnTo={{ pathname: '/quick/[action]', params: { action } }}>
    {user && <QuickTarget key={`${user._id}:${action}`} action={action} userId={user._id}/>}
  </MemberGate>;
}
