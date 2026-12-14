import { useEffect, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { meetupBetaChoices, meetupBetaQuestions, type MeetupBetaAnswers } from '../../../shared/liveWritingOrganization.js';
import { api, moderationImage } from '../api';
import { useResource } from '../useResource';
import { Button, Chip, ErrorBox, Field, TextAction, useUI } from '../ui';
import { AdminChapterPreview, AdminEntry, AdminLoadState, AdminPager, AdminRefresh, useAdminAction, type AdminChapterContent, type AdminPageMeta } from './AdminShared';

const categories = { other: 'Diğer', inappropriate: 'Uygunsuz içerik', copyright: 'Telif hakkı' } as const;
const reportStates = { pending: 'Bekliyor', resolved: 'Sonuçlandı', dismissed: 'Reddedildi' } as const;
const cases = { pending: 'Bekliyor', removed: 'Kaldırıldı', dismissed: 'Reddedildi', reversed: 'Geri alındı' } as const;
const kinds: Record<string, string> = { work: 'Eser', chapter: 'Bölüm', user: 'Kullanıcı', comment: 'Yorum', cover: 'Kapak', avatar: 'Profil fotoğrafı', banner: 'Profil kapağı', characterImage: 'Karakter portresi' };
const reasons: Record<string, string> = { spam: 'Spam', uygunsuz_icerik: 'Uygunsuz içerik', telif_ihlali: 'Telif hakkı', taciz: 'Taciz', nefret_soylemi: 'Nefret söylemi', diger: 'Diğer' };
const stages: Record<string, string> = { received: 'Alındı', reviewing: 'İncelemede', awaiting_information: 'Ek bilgi bekliyor', decided: 'Sonuçlandı', appeal_review: 'İtiraz incelemesi' };
const outcomes = { upheld: 'İhlal var', dismissed: 'Reddet', inconclusive: 'Sonuçsuz' } as const;
type Target = AdminChapterContent & { kullaniciAdi?: string; originalContent?: string };
type Report = { _id: string; status: keyof typeof reportStates; targetType: string; reason: string; description?: string; targetObj?: Target | null;
  contentCase?: string | null; reporter?: { kullaniciAdi: string } | null };
type ReportDetail = Report & { canManage: boolean; revision?: number; stage?: string; originalWork?: string; adminNote?: string;
  evidenceSnapshot?: { capturedAt?: string; target?: AdminChapterContent }; history?: { kind: string; text: string }[] };
type CaseDetail = { item: { _id: string; kind: string; asset?: string; revision: number; version?: string; status: keyof typeof cases;
  snapshot?: AdminChapterContent; events: { action: string; reason: string }[] }; complaints: { _id: string; reason: string; description?: string }[];
  current?: AdminChapterContent | null; canDecide: boolean };

export function AdminReports() {
  const { styles } = useUI();
  const [page, setPage] = useState(1);
  const [category, setCategory] = useState<keyof typeof categories>('other');
  const [status, setStatus] = useState<keyof typeof reportStates>('pending');
  const [open, setOpen] = useState('');
  const reports = useResource<{ sikayetler: Report[]; meta: AdminPageMeta }>(`/admin/reports?category=${category}&status=${status}&sayfa=${page}&limit=10`);
  const go = (next: number) => { setPage(next); setOpen(''); };
  return <>
    <View style={styles.row}>{(Object.keys(categories) as (keyof typeof categories)[]).map(key => <Chip key={key} title={categories[key]} selected={category === key} onPress={() => { setCategory(key); go(1); }}/>)}</View>
    <View style={styles.row}>{(Object.keys(reportStates) as (keyof typeof reportStates)[]).map(key => <Chip key={key} title={reportStates[key]} selected={status === key} onPress={() => { setStatus(key); go(1); }}/>)}</View>
    <AdminRefresh onPress={reports.reload} busy={reports.loading}/>
    <AdminLoadState {...reports} empty={reports.data?.sikayetler.length === 0 ? 'Bildirim yok.' : undefined}/>
    <View>{reports.data?.sikayetler.map(item => <AdminEntry key={item._id} title={item.targetObj?.title || item.targetObj?.kullaniciAdi || kinds[item.targetType] || 'Bildirim'}
      detail={[reasons[item.reason], item.reporter?.kullaniciAdi].filter(Boolean).join(' · ')}>
      <TextAction title={open === item._id ? 'Kapat' : 'Bildirimi aç'} onPress={() => setOpen(open === item._id ? '' : item._id)}/>
      {open === item._id && (item.contentCase ? <ContentCase id={item.contentCase} refresh={reports.reload}/> : <ReportDetails row={item} refresh={reports.reload}/>)}
    </AdminEntry>)}</View>
    <AdminPager page={page} pages={reports.data?.meta.toplamSayfa ?? 0} busy={reports.loading} change={go}/>
  </>;
}

function ReportDetails({ row, refresh }: { row: Report; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const detail = useResource<{ report: ReportDetail }>(`/admin/reports/${row._id}`);
  const report = detail.data?.report;
  const path = `/admin/reports/${row._id}`;
  const decide = (decision: 'resolve' | 'dismiss') => action.confirm(decision === 'resolve' ? 'Bildirim sonuçlansın mı?' : 'Bildirim reddedilsin mi?', reasons[row.reason] || 'Bildirim', async () => {
    await api(`${path}/${decision}`, 'PUT');
    await detail.reload();
    await refresh();
  });
  return <>
    <AdminLoadState {...detail}/>
    {report && <>
      {!!report.description && <Text style={styles.text}>{report.description}</Text>}
      {report.reason === 'telif_ihlali' ? <CopyrightReview report={report} refresh={async () => { await detail.reload(); await refresh(); }}/>
        : <>
          {row.targetType === 'comment' && <Text selectable style={styles.text}>{row.targetObj?.originalContent || row.targetObj?.content || 'Yorum açılamıyor.'}</Text>}
          {report.status === 'pending' && report.canManage && <View style={styles.row}>
            <Button title="Sonuçlandır" busy={action.busy} onPress={() => decide('resolve')}/>
            <Button secondary title="Reddet" busy={action.busy} onPress={() => decide('dismiss')}/>
          </View>}
        </>}
    </>}
    <ErrorBox error={action.error}/>
  </>;
}

function CopyrightReview({ report, refresh }: { report: ReportDetail; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [text, setText] = useState('');
  const [outcome, setOutcome] = useState<keyof typeof outcomes>('inconclusive');
  const [showEvidence, setShowEvidence] = useState(false);
  const stage = report.stage || (report.status === 'pending' ? 'received' : 'decided');
  const reviewing = stage === 'reviewing' || stage === 'appeal_review';
  const operate = (operation: 'review' | 'request_information' | 'decision') => action.confirm(
    operation === 'review' ? 'İnceleme başlasın mı?' : operation === 'request_information' ? 'Ek bilgi istensin mi?' : 'Karar kaydedilsin mi?',
    'Telif hakkı bildirimi', async () => {
      await api(`/admin/reports/${report._id}/workflow`, 'POST', { revision: report.revision ?? 0, operation,
        ...(operation === 'request_information' ? { text: text.trim() } : operation === 'decision' ? { rationale: text.trim(), outcome, action: 'none' } : {}) });
      setText('');
      await refresh();
    });
  return <>
    <Text style={styles.muted}>{stages[stage]}</Text>
    {!!report.originalWork && <Text selectable style={styles.text}>{report.originalWork}</Text>}
    {report.evidenceSnapshot?.target && <>
      <TextAction title={showEvidence ? 'Kanıtı kapat' : 'Başvuru anındaki içeriği göster'} onPress={() => setShowEvidence(!showEvidence)}/>
      {showEvidence && <AdminChapterPreview item={report.evidenceSnapshot.target}/>}
    </>}
    {report.history?.map((entry, index) => <Text key={index} style={styles.muted}>{entry.text}</Text>)}
    {report.canManage && stage === 'received' && <Button title="İncelemeye al" busy={action.busy} onPress={() => operate('review')}/>}
    {report.canManage && reviewing && <>
      <Field label="Gerekçe veya ek bilgi talebi" multiline maxLength={4000} value={text} onChangeText={setText} editable={!action.busy}/>
      <View style={styles.row}>{(Object.keys(outcomes) as (keyof typeof outcomes)[]).map(key => <Chip key={key} title={outcomes[key]} selected={outcome === key} onPress={() => setOutcome(key)}/>)}</View>
      <View style={styles.row}>
        <Button title="Kararı kaydet" busy={action.busy} disabled={!text.trim()} onPress={() => operate('decision')}/>
        <Button secondary title="Ek bilgi iste" busy={action.busy} disabled={!text.trim()} onPress={() => operate('request_information')}/>
      </View>
    </>}
    <ErrorBox error={action.error}/>
  </>;
}

function EvidenceImage({ id, loaded }: { id: string; loaded: (value: boolean) => void }) {
  const [source, setSource] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); setError(new Error('Görsel kanıt zamanında yüklenemedi.')); }, 20000);
    void moderationImage(id, controller.signal).then(uri => { if (!controller.signal.aborted) setSource(uri); })
      .catch(reason => { if (!controller.signal.aborted) setError(reason); }).finally(() => clearTimeout(timeout));
    return () => { controller.abort(); clearTimeout(timeout); };
  }, [id, attempt]);
  return <>
    <AdminLoadState loading={!source && !error} error={error} reload={() => { setSource(''); setError(null); setAttempt(n => n + 1); loaded(false); }}/>
    {!!source && <Image source={{ uri: source }} resizeMode="contain" accessibilityLabel="Şikâyet konusu görsel"
      style={{ width: '100%', height: 300 }} onLoad={() => loaded(true)}
      onError={() => { setError(new Error('Görsel kanıt açılamadı.')); setSource(''); loaded(false); }}/>}
  </>;
}

function ContentCase({ id, refresh }: { id: string; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const detail = useResource<CaseDetail>(`/moderation/cases/${id}`);
  const action = useAdminAction();
  const [reason, setReason] = useState('');
  const [showCurrent, setShowCurrent] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [imageRequested, setImageRequested] = useState(false);
  const detailData = detail.data;
  if (!detailData) return <AdminLoadState {...detail}/>;
  const { item, complaints, current, canDecide } = detailData;
  const evidenceReady = item.kind === 'chapter' ? !!item.snapshot?.content : imageReady;
  const decision = (verb: 'remove' | 'dismiss' | 'reverse', label: string) => action.confirm(label, kinds[item.kind] || 'Bildirim', async () => {
    await api(`/moderation/cases/${id}/decision`, 'POST', { action: verb, reason: reason.trim(), revision: item.revision });
    setReason('');
    await detail.reload();
    await refresh();
  });
  return <>
    <AdminLoadState {...detail}/>
    <Text style={styles.muted}>{cases[item.status]}</Text>
    {item.kind === 'chapter' && <>
      {item.snapshot && <AdminChapterPreview item={item.snapshot}/>}
      {current && <TextAction title={showCurrent ? 'Güncel metni kapat' : 'Güncel metni göster'} onPress={() => setShowCurrent(!showCurrent)}/>}
      {showCurrent && current && <AdminChapterPreview item={current}/>}
    </>}
    {!!item.asset && <>
      <TextAction title={imageRequested ? 'Görseli kapat' : 'Görsel kanıtı aç'} onPress={() => { setImageReady(false); setImageRequested(!imageRequested); }}/>
      {imageRequested && <EvidenceImage id={id} loaded={setImageReady}/>}
    </>}
    {complaints.map(entry => <Text key={entry._id} style={styles.text}>{[reasons[entry.reason], entry.description].filter(Boolean).join(' · ')}</Text>)}
    {item.events.map((entry, i) => <Text key={i} style={styles.muted}>{entry.reason}</Text>)}
    {canDecide && (item.status === 'pending' || item.status === 'removed') && <>
      {!evidenceReady && <Text style={styles.muted}>Karar vermek için kanıtı aç.</Text>}
      <Field label="Karar gerekçesi" multiline maxLength={4000} value={reason} onChangeText={setReason} editable={!action.busy}/>
      <View style={styles.row}>
        {item.status === 'pending' ? <>
          <Button title="İçeriği kaldır" busy={action.busy} disabled={!evidenceReady || !reason.trim()} onPress={() => decision('remove', 'İçerik kaldırılsın mı?')}/>
          <Button secondary title="Bildirimi reddet" busy={action.busy} disabled={!evidenceReady || !reason.trim()} onPress={() => decision('dismiss', 'Bildirim reddedilsin mi?')}/>
        </> : <Button secondary title="Kararı geri al" busy={action.busy} disabled={!reason.trim()} onPress={() => decision('reverse', 'Karar geri alınsın mı?')}/>}
      </View>
    </>}
    <ErrorBox error={action.error}/>
  </>;
}

const feedbackStates = { new: 'Yeni', reviewing: 'İncelemede', closed: 'Kapalı' } as const;
type Feedback = { _id: string; subject: string; message: string; kind: 'suggestion' | 'complaint'; status: keyof typeof feedbackStates;
  author?: { kullaniciAdi: string } | null; workshopAnswers?: MeetupBetaAnswers };

export function AdminFeedback() {
  const { styles } = useUI();
  const [status, setStatus] = useState<keyof typeof feedbackStates>('new');
  const [page, setPage] = useState(1);
  const resource = useResource<{ items: Feedback[]; pages: number }>(`/feedback?status=${status}&page=${page}`);
  return <>
    <View style={styles.row}>{(Object.keys(feedbackStates) as (keyof typeof feedbackStates)[]).map(key => <Chip key={key} title={feedbackStates[key]} selected={status === key} onPress={() => { setStatus(key); setPage(1); }}/>)}</View>
    <AdminRefresh busy={resource.loading} onPress={resource.reload}/>
    <AdminLoadState {...resource} empty={resource.data?.items.length === 0 ? 'Geri bildirim yok.' : undefined}/>
    <View>{resource.data?.items.map(item => <FeedbackEntry key={item._id} item={item} refresh={resource.reload}/>)}</View>
    <AdminPager page={page} pages={resource.data?.pages ?? 0} busy={resource.loading} change={setPage}/>
  </>;
}

function FeedbackEntry({ item, refresh }: { item: Feedback; refresh: () => Promise<void> }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [open, setOpen] = useState(false);
  const setStatus = (next: keyof typeof feedbackStates) => action.run(async () => {
    await api(`/feedback/${item._id}`, 'PATCH', { status: next });
    await refresh();
  });
  return <AdminEntry title={item.subject} detail={[item.kind === 'suggestion' ? 'Öneri' : 'Şikâyet', item.author?.kullaniciAdi].filter(Boolean).join(' · ')}>
    <TextAction title={open ? 'Kapat' : 'Geri bildirimi aç'} onPress={() => setOpen(!open)}/>
    {open && <>
      <Text selectable style={styles.text}>{item.message}</Text>
      {item.workshopAnswers && (Object.keys(item.workshopAnswers) as (keyof MeetupBetaAnswers)[]).map(key => {
        const value = item.workshopAnswers?.[key];
        return value && <Text key={key} style={styles.muted}>{meetupBetaQuestions[key]} {meetupBetaChoices[value]}</Text>;
      })}
      <View style={styles.row}>
        {item.status !== 'reviewing' && <TextAction title="İncelemeye al" disabled={action.busy} onPress={() => setStatus('reviewing')}/>}
        {item.status !== 'closed' && <TextAction title="Dosyayı kapat" disabled={action.busy} onPress={() => setStatus('closed')}/>}
      </View>
    </>}
    <ErrorBox error={action.error}/>
  </AdminEntry>;
}
