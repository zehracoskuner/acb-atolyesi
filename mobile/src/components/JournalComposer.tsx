import { readPrivate, removePrivate, writePrivate } from '../privateVault';
import { usePreventRemove } from '@react-navigation/native';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { activeAccountId, api } from '../api';
import { editJournalDraft, emptyJournalDraft, journalDraftKey, journalRequestId, JOURNAL_LIMIT, parseJournalDraft, type JournalDraft } from '../journalDraft';
import { useSession } from '../session';
import type { FeedItem, Work } from '../types';
import { Avatar, Button, Chip, ErrorBox, fonts, IconButton, Loading, TextAction, useAction, useUI } from '../ui';
import { useResource } from '../useResource';
import { FocusedInput } from './KeyboardViewport';

const audiences = [
  { value: 'public', label: 'Herkese açık', icon: 'globe-outline' },
  { value: 'followers', label: 'Takipçilere açık', icon: 'people-outline' },
  { value: 'private', label: 'Yalnızca ben', icon: 'lock-closed-outline' },
] as const;

// Profile and the separate sharing route use the same account-scoped draft.
const disk = new Map<string, Promise<unknown>>();
function journalOperation<T>(key: string, run: () => Promise<T>) {
  const next = (disk.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
  disk.set(key, next);
  return next.finally(() => { if (disk.get(key) === next) disk.delete(key); });
}

export function JournalComposer({ userId, id, inline = false, onClose }: { userId: string; id?: string; inline?: boolean; onClose?: () => void }) {
  const { styles, colors } = useUI(); const { user } = useSession(); const action = useAction();
  const key = journalDraftKey(userId, id);
  const [draft, setDraft] = useState<JournalDraft>(emptyJournalDraft);
  const latest = useRef(draft);
  const [ready, setReady] = useState(false), [saved, setSaved] = useState(true), [confirmed, setConfirmed] = useState(false), [finished, setFinished] = useState(false);
  const [error, setError] = useState<unknown>(null), [attempt, setAttempt] = useState(0);
  const [options, setOptions] = useState<'audience' | 'work' | null>(null);
  const [height, setHeight] = useState(66), [inputFocused, setInputFocused] = useState(false);
  const [notice, setNotice] = useState('');
  const version = useRef(0);
  const works = useResource<{ items: Work[] }>(!id && (options === 'work' || draft.relatedWork) ? '/user/works' : null);
  useFocusEffect(useCallback(() => {
    let active = true;
    if (attempt > 0) setError(null);
    const startingVersion = version.current;
    void journalOperation(key, async () => {
      const raw = await readPrivate(userId, key);
      return raw ? parseJournalDraft(raw) : null;
    }).then(async local => {
      const item = id ? (await api<{ item: FeedItem }>(`/logs/${id}/detail`)).item : null;
      if (item && item.author?._id !== userId) throw new Error('Bu günlüğü düzenleme yetkin yok.');
      if (!active || version.current !== startingVersion) return;
      const next = local ?? (item ? { content: item.content ?? '', visibility: item.visibility || 'public', relatedWork: item.relatedWork?._id || '' } : emptyJournalDraft);
      latest.current = next;
      setDraft(next); setReady(true); setSaved(true); setError(null);
    }).catch(failure => { if (active) setError(failure); });
    return () => { active = false; };
  }, [key, id, userId, attempt]));

  const persist = (next: JournalDraft) => {
    latest.current = next; setDraft(next); setSaved(false);
    const revision = ++version.current;
    const operation = journalOperation(key, () => writePrivate(userId, key, JSON.stringify(next)));
    void operation.then(() => {
      if (revision === version.current) { setSaved(true); setError(null); }
    }, failure => { if (revision === version.current) setError(failure); });
    return operation;
  };
  const edit = (changes: Partial<Omit<JournalDraft, 'clientRequestId'>>) => {
    setNotice('');
    void persist(editJournalDraft(latest.current, changes));
  };
  usePreventRemove(!saved || (action.busy && !confirmed), () => setError(new Error(action.busy ? 'Paylaşımın sonucu bekleniyor.' : 'Cihaz kaydı tamamlanamadı. Taslağı yeniden kaydet.')));
  useEffect(() => {
    if (finished && !action.busy && activeAccountId() === userId) onClose?.();
  }, [finished, action.busy, onClose, userId]);

  const count = draft.content.trim().length;
  const remaining = JOURNAL_LIMIT - count;
  const audience = audiences.find(item => item.value === draft.visibility) ?? audiences[0];
  const published = works.data?.items.filter(work => work.status === 'published');
  const related = published?.find(work => work._id === draft.relatedWork);
  const unavailableWork = !id && !!draft.relatedWork && !related;
  const editable = ready && !action.busy && !confirmed && !finished;
  const canSubmit = editable && saved && count > 0 && remaining >= 0 && !unavailableWork;
  const finish = async () => {
    await journalOperation(key, () => removePrivate(userId, [key]));
    if (activeAccountId() !== userId) return;
    setConfirmed(false);
    if (!inline) { setFinished(true); return; }
    latest.current = emptyJournalDraft;
    setDraft(emptyJournalDraft); setOptions(null); setHeight(66);
    setNotice('Günlüğün paylaşıldı.');
  };
  const submit = () => action.run(async () => {
    if (activeAccountId() !== userId || !canSubmit) return;
    const snapshot = latest.current;
    const intent = id || snapshot.clientRequestId ? snapshot : { ...snapshot, clientRequestId: journalRequestId() };
    await persist(intent);
    if (activeAccountId() !== userId) return;
    const { content, visibility, relatedWork, clientRequestId } = intent;
    const { item } = await api<{ item: FeedItem }>(id ? `/logs/${id}` : '/logs', id ? 'PATCH' : 'POST', id ? { content, visibility } : { content, visibility, relatedWork: relatedWork || undefined, clientRequestId });
    if (!item?._id) throw new Error('Paylaşımın sonucu doğrulanamadı. Tekrar deneyebilirsin.');
    setConfirmed(true);
    await finish();
  });
  const buttonTitle = id ? 'Kaydet' : 'Paylaş';
  const measureInput = (pixels: number) => setHeight(Math.max(66, Math.min(218, Math.ceil(pixels))));
  const textPadding = { paddingHorizontal: 8, paddingTop: 5, paddingBottom: 8 };
  return <View style={{ gap: inline ? 4 : 12, paddingVertical: inline ? 10 : 0,
    borderBottomWidth: inline ? StyleSheet.hairlineWidth : 0, borderColor: colors.divider }}>
    {!inline && <View style={[styles.row, { justifyContent: 'space-between', borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.divider, paddingBottom: 8 }]}>
      <View style={[styles.row, { flex: 1, flexWrap: 'nowrap', gap: 6 }]}>
        <IconButton icon="close-outline" label="Paylaşımı kapat" onPress={onClose ?? (() => {})}/>
        <Text accessibilityRole="header" style={[styles.text, { fontFamily: fonts.semibold, flexShrink: 1 }]}>{id ? 'Günlüğü düzenle' : 'Yeni paylaşım'}</Text>
      </View>
      <Button title={buttonTitle} busy={action.busy} disabled={!canSubmit} onPress={submit}/>
    </View>}
    {!ready && !error && <Loading/>}
    {ready && <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <Avatar name={user?.kullaniciAdi} uri={user?.avatarUrl} size={32}/>
      <View style={{ flex: 1, minWidth: 0 }}>
        {Platform.OS === 'web' && <Text aria-hidden accessible={false} pointerEvents="none"
          onLayout={event => measureInput(event.nativeEvent.layout.height)}
          style={[styles.text, textPadding, { position: 'absolute', left: 0, right: 0, opacity: 0 }]}>{draft.content}{'\u200b'}</Text>}
        <FocusedInput accessibilityLabel="Günlük metni" multiline autoFocus={!inline} editable={editable} value={draft.content}
          onFocus={() => setInputFocused(true)} onBlur={() => setInputFocused(false)}
          onChangeText={content => edit({ content })} placeholder={inline ? 'Bugün aklından neler geçiyor?' : 'Bir şey paylaş…'}
          placeholderTextColor={colors.placeholder} selectionColor={colors.accent}
          onContentSizeChange={Platform.OS === 'web' ? undefined : event => measureInput(event.nativeEvent.contentSize.height)}
          style={[styles.text, textPadding, { height: inline ? height : Math.max(height, 148), textAlignVertical: 'top', borderBottomWidth: StyleSheet.hairlineWidth,
            color: colors.textPrimary, backgroundColor: inline ? 'transparent' : colors.inputSurface,
            borderColor: inputFocused ? colors.focusBorder : 'transparent' }]}/>
      </View>
    </View>}
    {ready && <>
      <View style={[styles.row, { columnGap: 10, justifyContent: inline ? 'space-between' : 'flex-start' }]}>
        <View style={[styles.row, { flex: 1, columnGap: 8 }]}>
          <TextAction title={audience.label} icon={audience.icon} disabled={!editable} onPress={() => setOptions(options === 'audience' ? null : 'audience')}/>
          {!id && <TextAction title={related?.title || 'Eser bağla'} icon="link-outline" disabled={!editable} onPress={() => setOptions(options === 'work' ? null : 'work')}/>}
        </View>
        {inline && <TextAction title={action.busy ? 'Gönderiliyor…' : buttonTitle} icon="send-outline" disabled={!canSubmit} onPress={submit}/>}
      </View>
      {options === 'audience' && <View style={styles.row}>{audiences.map(item => <Chip key={item.value} title={item.label} selected={draft.visibility === item.value} disabled={!editable}
        onPress={() => { edit({ visibility: item.value }); setOptions(null); }}/>)}</View>}
      {options === 'work' && <>
        <View style={styles.row}>{!!draft.relatedWork && <Chip title="Bağlantıyı kaldır" disabled={!editable} onPress={() => { edit({ relatedWork: '' }); setOptions(null); }}/>}
          {published?.map(work => <Chip key={work._id} title={work.title} selected={draft.relatedWork === work._id} disabled={!editable}
            onPress={() => { edit({ relatedWork: work._id }); setOptions(null); }}/>)}</View>
        {works.loading && !works.data && <Loading/>}
        {published?.length === 0 && <Text style={styles.muted}>Yayımlanmış eserin yok.</Text>}
      </>}
      {unavailableWork && !!works.data && <Text style={styles.muted}>Bağlı eser artık listede yok.</Text>}
      <ErrorBox error={works.error} retry={works.reload}/>
    </>}
    {(!saved || remaining < 80) && <View style={[styles.row, { justifyContent: 'space-between' }]}>
      {remaining < 80 && <Text accessibilityLiveRegion="polite" style={[styles.muted, remaining < 0 && { color: colors.error }]}>{remaining < 0 ? `${-remaining} karakter fazla` : `${count}/${JOURNAL_LIMIT}`}</Text>}
      {!saved && !error && <Text style={styles.muted}>Taslak kaydediliyor…</Text>}
    </View>}
    <ErrorBox error={error} retry={() => { if (ready) void persist(latest.current); else setAttempt(value => value + 1); }}/>
    <ErrorBox error={action.error} retry={confirmed ? () => action.run(finish) : canSubmit ? submit : undefined}/>
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.muted}>{notice}</Text>}
  </View>;
}
