import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { FormDraft } from '../formDraftEngine';
import { IconButton, SectionHeading, TextAction, Title, fonts, useUI } from '../ui';

type Description = { title: string; text: string; source?: string };
export type ArchiveRecord = Description & { id: string; updatedAt?: string };
type ArchiveRow = Description & {
  key: string; recordId?: string; localId?: string; updatedAt?: string | number; status?: string;
};

const draftStatus = (draft: FormDraft) => draft.conflict ? 'Sürüm çakışması' : draft.dirty ? 'Cihaz taslağı' : 'Cihaz kopyası';
const linkedId = (draft: FormDraft) => draft.recordId ?? draft.conflict?.recordId;

export function archiveRows(records: ArchiveRecord[] | undefined, drafts: FormDraft[], describe: (draft: FormDraft) => Description) {
  const byRecord = new Map<string, FormDraft>();
  const savedIds = new Set(records?.map(record => record.id));
  const localRows: ArchiveRow[] = [];
  for (const draft of drafts) {
    const id = linkedId(draft);
    const pending = draft.dirty || !!draft.conflict;
    if (id && savedIds.has(id)) {
      const previous = byRecord.get(id);
      if (!previous || pending && !previous.dirty && !previous.conflict) byRecord.set(id, draft);
    } else if (!records || pending) {
      localRows.push({ key: draft.localId, localId: draft.localId, ...describe(draft), updatedAt: draft.editedAt, status: draftStatus(draft) });
    }
  }
  const savedRows: ArchiveRow[] = (records ?? []).map(record => {
    const draft = byRecord.get(record.id);
    const pending = draft && (draft.dirty || draft.conflict) ? describe(draft) : null;
    return {
      key: record.id, recordId: record.id, ...record,
      ...(pending && draft ? { ...pending, status: draftStatus(draft), updatedAt: draft.editedAt } : {}),
      source: record.source || pending?.source,
      localId: draft && !draft.recordId ? draft.localId : undefined,
    };
  });
  return { localRows, savedRows };
}

const fold = (text: string) => text.normalize('NFC').toLocaleLowerCase('tr-TR');
export function filterArchive(rows: ArchiveRow[], query: string) {
  const term = fold(query.trim());
  return term ? rows.filter(row => fold(row.title).includes(term) || fold(row.text).includes(term)) : rows;
}

const dateFormat = new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', year: 'numeric' });
function dateLabel(value?: string | number) {
  if (value == null) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : '';
}

export function ArchiveHeading({ title, action, create, disabled }: { title: string; action?: string; create: () => void; disabled?: boolean }) {
  return <View style={layout.heading}>
    <View style={{ flex: 1, minWidth: 0 }}><Title>{title}</Title></View>
    {action && <TextAction title={action} icon="add-outline" disabled={disabled} onPress={create}/>}
  </View>;
}

export function RecordArchive({ saved, drafts, disabled, open, remove }: {
  saved: ArchiveRow[]; drafts: ArchiveRow[]; disabled: boolean;
  open: (recordId?: string, localId?: string) => void; remove: (recordId: string) => void;
}) {
  const { colors, styles } = useUI();
  const [menu, setMenu] = useState<string>();
  if (!saved.length && !drafts.length) return null;
  const renderRow = (row: ArchiveRow) => {
    const title = row.title.trim() || (row.recordId ? 'Başlıksız' : 'Yeni cihaz taslağı');
    const text = row.text.trim();
    const excerpt = text.slice(0, 420).replace(/\s+/gu, ' ').trimEnd();
    const preview = text.length > 420 ? excerpt + '…' : excerpt;
    const metadata = [row.source, row.status, dateLabel(row.updatedAt)].filter(Boolean).join(' · ');
    const active = menu === row.key;
    const edit = () => { setMenu(undefined); open(row.recordId, row.localId); };
    return <View key={row.key} testID="archive-row" style={[layout.record, { borderColor: colors.divider }]}>
      <View style={layout.line}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${title}, aç`} disabled={disabled} onPress={edit}
          style={({ pressed }) => [layout.recordBody, { backgroundColor: pressed ? colors.pressedSurface : 'transparent' }]}>
          <Text numberOfLines={2} style={[styles.text, layout.recordTitle]}>{title}</Text>
          {!!preview && <Text numberOfLines={3} style={styles.muted}>{preview}</Text>}
          {!!metadata && <Text style={[styles.muted, layout.metadata]}>{metadata}</Text>}
        </Pressable>
        {row.recordId && <IconButton icon="ellipsis-horizontal" label={`${title}, seçenekler`} expanded={active} active={active}
          onPress={() => { if (!disabled) setMenu(active ? undefined : row.key); }}/>}
      </View>
      {active && row.recordId && <View style={[layout.menu, { borderColor: colors.divider, backgroundColor: colors.modalSurface }]}>
        <TextAction title="Düzenle" icon="create-outline" disabled={disabled} onPress={edit}/>
        <TextAction title="Sil" icon="trash-outline" danger disabled={disabled} onPress={() => {
          setMenu(undefined); remove(row.recordId!);
        }}/>
      </View>}
    </View>;
  };
  return <View style={{ gap: 12 }}>
    {!!drafts.length && <View><SectionHeading title="Cihaz taslakları"/>{drafts.map(renderRow)}</View>}
    {!!saved.length && <View>{saved.map(renderRow)}</View>}
  </View>;
}

const layout = StyleSheet.create({
  heading: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  record: { borderBottomWidth: StyleSheet.hairlineWidth },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  recordBody: { flex: 1, minWidth: 0, minHeight: 48, paddingVertical: 9, gap: 3 },
  recordTitle: { fontFamily: fonts.semibold, fontSize: 16, lineHeight: 22 },
  metadata: { fontSize: 12, lineHeight: 17 },
  menu: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 20, borderTopWidth: StyleSheet.hairlineWidth },
});
