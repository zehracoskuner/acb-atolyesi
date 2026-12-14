import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { archiveCategories, archiveFilterFields, archiveQuery, archiveRecordHeading, archiveRecordLines, archiveRowKey,
  archiveSummaryCells, archiveViews, type ArchiveRecord, type ArchiveResponse, type ArchiveView } from '../../../shared/liveWritingArchiveAdmin';
import { api, downloadAdminArchive, message } from '../api';
import { Button, Chip, Field, SectionHeading, useUI } from '../ui';
import { mobileLiveEventsPath } from './AdminLiveWritingForms';

export function ArchiveEntry({ record, children }: { record: ArchiveRecord; children?: React.ReactNode }) {
  const { styles } = useUI();
  const title = archiveRecordHeading(record);
  return <View style={styles.card}>
    {title && <SectionHeading title={title}/>}
    {archiveRecordLines(record).map((line, index) => <Text key={index} style={styles.muted}>{line}</Text>)}
    {!!record.text && <Text selectable style={styles.text}>{record.text}</Text>}
    {children}
  </View>;
}

type Category = ArchiveView | 'detail' | 'person';
type Values = Record<string, string | undefined>;
export default function AdminLiveWritingArchive({ id }: { id: string }) {
  const { styles } = useUI();
  const path = `${mobileLiveEventsPath}/${id}/archive`;
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState<Category>('summary');
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Values>({});
  const [applied, setApplied] = useState<Values>({});
  const [showFilters, setShowFilters] = useState(false);
  const [details, setDetails] = useState<Values>();
  const [data, setData] = useState<ArchiveResponse>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const download = useRef<AbortController | null>(null);
  const request = useRef(0);
  useEffect(() => () => { download.current?.abort(); request.current += 1; }, []);
  async function load(next: Category, nextPage = 1, nextFilters = applied, detail?: Values) {
    const sequence = ++request.current;
    setCategory(next); setPage(nextPage); setDetails(detail); setData(undefined); setError('');
    try {
      const result = await api<ArchiveResponse>(`${path}?${archiveQuery({ ...nextFilters, ...detail, category: next, page: nextPage })}`);
      if (request.current === sequence) setData(result);
    } catch (cause) { if (request.current === sequence) setError(message(cause)); }
  }
  async function getZip(type: 'full' | 'filtered', selected?: string) {
    if (download.current) return;
    const controller = new AbortController();
    download.current = controller; setBusy(true); setError('');
    try {
      await downloadAdminArchive(`${path}/download?${archiveQuery(type === 'full' ? { type } : { ...applied, type, categories: selected })}`, controller.signal);
      if (category === 'history') await load('history');
    } catch (cause) { if (!controller.signal.aborted) setError(message(cause)); }
    finally { download.current = null; setBusy(false); }
  }
  const summary = data?.summary;
  const inDetail = category === 'detail' || category === 'person';
  return <View style={styles.card}>
    <SectionHeading title="Arşiv ve raporlar"/>
    <Button secondary title={open ? 'Arşivi kapat' : 'Arşivi incele'} onPress={() => {
      setOpen(!open);
      if (!open) void load('summary');
      else { request.current += 1; download.current?.abort(); setData(undefined); }
    }}/>
    {open && <>
      <View style={styles.row}>{Object.entries(archiveViews).map(([key, label]) =>
        <Chip key={key} title={label} selected={category === key} onPress={() => void load(key as ArchiveView)}/>)}</View>
      <Button secondary title="Arşiv filtreleri" onPress={() => setShowFilters(!showFilters)}/>
      {showFilters && <View style={styles.card}>
        {archiveFilterFields.map(({ key, label, options }) => options ? <View key={key}>
          <Text style={styles.text}>{label}</Text>
          <View style={styles.row}>{Object.entries({ '': 'Tümü', ...options }).map(([value, title]) =>
            <Chip key={value} title={title} selected={(filters[key] ?? '') === value} onPress={() => setFilters({ ...filters, [key]: value })}/>)}</View>
        </View> : <Field key={key} label={label} maxLength={key === 'user' ? 24 : 4} keyboardType={key === 'user' ? 'default' : 'number-pad'}
          value={filters[key] ?? ''} onChangeText={value => setFilters({ ...filters, [key]: value })}/>)}
        <View style={styles.row}><Button secondary title="Filtreleri uygula" onPress={() => { setApplied(filters); void load(inDetail ? 'summary' : category, 1, filters); }}/>
          <Button secondary title="Temizle" onPress={() => { setFilters({}); setApplied({}); void load('summary', 1, {}); }}/></View>
      </View>}
      {Object.values(applied).some(Boolean) && <Text style={styles.muted}>Filtreler etkin</Text>}
      <View style={styles.row}>
        <Button secondary disabled={busy || !summary} title={summary?.preliminary ? 'Tam ön inceleme arşivini indir' : 'Tam kesinleşmiş arşivi indir'} onPress={() => void getZip('full')}/>
        <Button secondary disabled={busy || !summary} title="Filtreli arşivi indir" onPress={() => void getZip('filtered')}/>
        {Object.hasOwn(archiveCategories, category) && <Button secondary disabled={busy || !summary}
          title={`${archiveCategories[category as keyof typeof archiveCategories]} dosyasını indir`} onPress={() => void getZip('filtered', category)}/>}
        {busy && <Button secondary title="İndirmeyi iptal et" onPress={() => download.current?.abort()}/>}
      </View>
      {!!error && <Text accessibilityRole="alert" style={styles.text}>{error}</Text>}
      {!data && !error && <Text style={styles.muted}>Arşiv yükleniyor…</Text>}
      {!!summary && <Text style={styles.muted}>{summary.preliminary ? 'Ön inceleme' : 'Kesinleşmiş arşiv'} · Sonuç sürümü {summary.version ?? '—'}</Text>}
      {category === 'summary' && summary && <View style={styles.row}>{archiveSummaryCells(summary).map(([label, value]) =>
        <Text key={label} style={styles.text}>{label} · {value ?? '—'}</Text>)}</View>}
      {inDetail && data && <>
        <SectionHeading title={category === 'detail' ? 'Metin ayrıntısı' : 'Katılımcı ayrıntısı'}/>
        <Button secondary title="Listeye dön" onPress={() => void load(category === 'detail' ? 'texts' : 'participants')}/>
        {data.person && <ArchiveEntry record={data.person}/>}
        {data.text && <ArchiveEntry record={data.text}><Text style={styles.text}>Gerçek yazar · {data.text.username ?? data.text.userId}</Text></ArchiveEntry>}
        {data.result && <ArchiveEntry record={data.result}/>}
        {data.awards?.map((row, index) => <ArchiveEntry key={archiveRowKey(row, index)} record={row}/>)}
        <SectionHeading title="Yazar ve değerlendirici ilişkileri"/>
      </>}
      {data?.items?.length === 0 && <Text style={styles.muted}>Bu kapsamda kayıt bulunamadı.</Text>}
      {data?.items?.map((row, index) => <ArchiveEntry key={archiveRowKey(row, index)} record={row}>
        {category === 'texts' && <Button secondary title="Metin ayrıntısı" onPress={() => void load('detail', 1, applied, { submission: row.id })}/>}
        {category === 'participants' && <Button secondary title="Katılımcı ayrıntısı" onPress={() => void load('person', 1, applied, { participant: row.userId })}/>}
        {category === 'reviews' && row.submissionId && <Button secondary title="İlgili metni aç" onPress={() => void load('detail', 1, applied, { submission: row.submissionId })}/>}
        {data.feedback?.filter(item => item.reviewId === row.id).map(item => <ArchiveEntry key={item.id} record={item}/>)}
        {data.moderation?.filter(item => item.reviewId === row.id).flatMap(item => item.decisions ?? item.history ?? [])
          .map((item, position) => <ArchiveEntry key={archiveRowKey(item, position)} record={item}/>)}
        {(row.history ?? row.decisions ?? []).map((item, position) => <ArchiveEntry key={archiveRowKey(item, position)} record={item}/>)}
      </ArchiveEntry>)}
      <View style={styles.row}>
        {page > 1 && <Button secondary title="Önceki sayfa" onPress={() => void load(category, page - 1, applied, details)}/>}
        {!!data?.nextPage && <Button secondary title="Sonraki sayfa" onPress={() => void load(category, data.nextPage, applied, details)}/>}
      </View>
    </>}
  </View>;
}
