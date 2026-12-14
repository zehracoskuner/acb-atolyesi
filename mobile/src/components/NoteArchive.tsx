import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { api } from '../api';
import { noteText } from '../sharedNote';
import type { Note } from '../types';
import { useResource } from '../useResource';
import { confirmDelete, Empty, ErrorBox, Loading, Page, SearchField, useAction } from '../ui';
import { ArchiveEditor, useArchiveForm } from './ArchiveEditor';
import { archiveRows, ArchiveHeading, filterArchive, RecordArchive } from './RecordArchive';
import LiveWritingWorks from './LiveWritingWorks';

type NoteScope = { kind: 'personal'; account: string } | { kind: 'notes'; workId: string };
type OpenRequest = { newNote?: string; note?: string; local?: string };
const fromExercise = (id?: string) => !!id?.startsWith('atelier-note-');

export function NoteArchive({ scope, request, workshopOpen = false }: { scope: NoteScope; request?: OpenRequest; workshopOpen?: boolean }) {
  const personal = scope.kind === 'personal';
  const endpoint = personal ? '/notes' : `/works/${scope.workId}/notes`;
  const resource = useResource<{ items: Note[] }>(endpoint);
  const editor = useArchiveForm(personal ? { kind: 'personal' } : { kind: 'notes', workId: scope.workId }, resource.reload);
  const action = useAction();
  const [query, setQuery] = useState('');
  const handled = useRef<string | undefined>(undefined);
  const start = useRef(editor.start);
  start.current = editor.start;
  const notes = resource.data?.items;
  const draft = editor.engine?.draft;
  const account = personal ? scope.account : undefined;
  const { local, note, newNote } = request ?? {};

  useEffect(() => {
    if (account && notes && Platform.OS !== 'web') {
      void import('../librarySearch').then(search => search.cacheSearchNotes(account, notes)).catch(() => {});
    }
  }, [account, notes]);
  useEffect(() => {
    const target = local ? `local:${local}` : note ? `note:${note}` : newNote === '1' ? 'new' : undefined;
    if (!target || handled.current === target) return;
    handled.current = target;
    void start.current(note, local, true);
  }, [newNote, local, note]);
  useEffect(() => {
    if (account && draft?.recordId && !draft.dirty && Platform.OS !== 'web') {
      const id = draft.recordId;
      void import('../librarySearch').then(search => search.cacheSavedSearchNote(account, id, draft.data)).catch(() => {});
    }
  }, [account, draft]);

  const exerciseNotes = new Set(editor.drafts.filter(item => fromExercise(item.localId)).map(item => item.recordId));
  const records = notes?.map(item => ({
    id: item._id, title: item.title, text: (personal ? item.content : item.body) ?? '', updatedAt: item.updatedAt,
    source: personal && exerciseNotes.has(item._id) ? 'Egzersiz' : item.source === 'sceneSpark' ? 'Sahne Kıvılcımı' : undefined,
  }));
  const { localRows, savedRows } = archiveRows(records, editor.drafts, item => ({
    title: item.data.title, text: noteText(personal ? item.data.content : item.data.body),
    source: fromExercise(item.localId) ? 'Egzersiz' : undefined,
  }));
  const filteredNotes = filterArchive(savedRows, query);
  const filteredDrafts = filterArchive(localRows, query);
  const hasRows = savedRows.length + localRows.length > 0;
  const disabled = editor.busy || action.busy || !!draft;
  const open = (recordId?: string, localId?: string) => action.run(() => editor.start(recordId, localId));
  const remove = (id: string) => confirmDelete('Notu ve cihaz kopyasını sil?', () => action.run(async () => {
    await api(`${endpoint}/${id}`, 'DELETE');
    resource.setData(data => data && { items: data.items.filter(item => item._id !== id) });
    if (account && Platform.OS !== 'web') {
      await import('../librarySearch').then(search => search.removeFromLibrarySearch(account, 'note', id)).catch(() => {});
    }
    await editor.forget(id);
    await resource.reload();
  }));
  return <Page contentStyle={{ maxWidth: 720, gap: 12 }}>
    <ArchiveHeading title={personal ? 'Not defteri' : 'Eser notları'} action="Yeni not" create={() => open()} disabled={disabled}/>
    {personal && <LiveWritingWorks key={String(workshopOpen)} initiallyOpen={workshopOpen}/>}
    {hasRows && <SearchField compact placeholder="Notlarda ara" value={query} onChangeText={setQuery}/>}
    {!draft && <ErrorBox error={action.error || editor.error}/>}
    {resource.loading && !notes && <Loading/>}
    <ErrorBox error={resource.error} retry={resource.reload}/>
    {!resource.loading && !resource.error && notes && !hasRows && <Empty title="Henüz not yok."/>}
    {hasRows && query.trim() && !filteredNotes.length && !filteredDrafts.length && <Empty title="Aramana uygun not bulunamadı."/>}
    <RecordArchive saved={filteredNotes} drafts={filteredDrafts} disabled={disabled} open={open} remove={remove}/>
    <ArchiveEditor editor={editor} title={draft?.recordId ? 'Notu düzenle' : 'Yeni not'}
      exerciseTransfer={fromExercise(local) && draft?.localId === local}/>
  </Page>;
}
