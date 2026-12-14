import { useState } from 'react';
import { Text, View } from 'react-native';
import { liveEventDate } from '../../../shared/liveWritingAdmin';
import { contestAdminLines, evaluationActions, evaluationPath, evaluationRow, evaluationTotals, evaluationViews, moderationActions, pilotClosingLines, pilotEvaluationRates,
  type EvaluationAction, type EvaluationPage, type EvaluationView } from '../../../shared/liveWritingEvaluationAdmin';
import { api } from '../api';
import { Button, Chip, ErrorBox, Field, SectionHeading, useUI } from '../ui';
import { useResource } from '../useResource';
import { AdminEntry, AdminLoadState, AdminPager, AdminRefresh, useAdminAction } from './AdminShared';
import { mobileLiveEventsPath, type LiveEvent } from './AdminLiveWritingForms';

export default function AdminLiveWritingEvaluation({ item, reload, statusLabels }: {
  item: LiveEvent; reload: () => void; statusLabels: Record<string, string>;
}) {
  const { styles } = useUI();
  const action = useAdminAction();
  const [view, setView] = useState<EvaluationView>('groups');
  const [page, setPage] = useState(1);
  const [group, setGroup] = useState(0);
  const [version, setVersion] = useState(0);
  const [command, setCommand] = useState<{ name: EvaluationAction; assignment?: string; candidateKey?:string }>();
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [contestOpen,setContestOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [minutes, setMinutes] = useState('5');
  const base = `${mobileLiveEventsPath}/${item._id}/reviews`;
  const resource = useResource<EvaluationPage>(evaluationPath(base, view, page, group, version));
  const data = resource.data;
  const date = (at: string) => liveEventDate(at, item.timeZone);
  const labels = new Map(item.scoring?.criteria.map(({ id, label }) => [id, label]));
  const changeView = (next: EvaluationView, nextGroup = 0) => {
    setView(next); setPage(1); setGroup(nextGroup); setVersion(0); setCommand(undefined);
  };
  function prepare(name: EvaluationAction, assignment?: string) {
    setCommand({ name, assignment, candidateKey:data?.highlight?.key }); setReason(''); setMinutes('5');
  }
  function save() {
    if (!command || !data) return;
    void action.run(async () => {
      const { name, assignment } = command;
      const body = { action: name, reason, ...(['extend','contest_extend'].includes(name) && { minutes: Number(minutes) }),
        ...(name === 'publish_highlight' && { candidateKey:command.candidateKey }) };
      if (assignment) await api(`${base}/${assignment}/moderation`, 'PATCH', body);
      else await api(base, 'POST', { ...body, revision: data.revision });
      setCommand(undefined);
      resource.reload();
      if (!assignment) reload();
    });
  }
  const form = command && <View style={styles.card}>
    <SectionHeading title={evaluationActions[command.name]}/>
    <Field label="İşlem gerekçesi" multiline maxLength={500} value={reason} onChangeText={setReason} editable={!action.busy}/>
    {command.name === 'extend' && <Field label="Eklenecek dakika" keyboardType="number-pad" value={minutes} onChangeText={setMinutes} editable={!action.busy}/>}
    {command.name === 'contest_extend' && <Field label="Eklenecek gün" keyboardType="number-pad" value={minutes} onChangeText={setMinutes} editable={!action.busy}/>}
    <View style={styles.row}><Button title="Onayla" busy={action.busy} disabled={!reason.trim()} onPress={save}/>
      <Button secondary title="Vazgeç" disabled={action.busy} onPress={() => setCommand(undefined)}/></View>
  </View>;
  return <View style={styles.card}>
    <SectionHeading title="Anonim değerlendirme"/>
    <AdminRefresh onPress={resource.reload} busy={resource.loading || action.busy}/>
    {!!data && <>
      {data.tournament && <View style={styles.card}><SectionHeading title="Yarışma aşaması ve yeterlilik"/>
        {contestAdminLines(data.tournament).map(line => <Text key={line} style={styles.text}>{line}</Text>)}
        <Button secondary title="Metin dağılımı ve nihai puanlar" onPress={() => setContestOpen(!contestOpen)}/>
        {contestOpen && <>
          {data.tournament.samples.map(row => <Text key={row.code} style={styles.muted}>{row.code} · {row.category ?? '—'} · İlk tur {row.assigned} atama / {row.first} geçerli · Topluluk {row.community} · Toplam {row.total}
            {row.admitted && ` · ${Math.max(0,data.tournament!.minimum-row.total)} eksik`}</Text>)}
          {data.tournament.phase === 'final' && data.tournament.standings.map(row => <Text key={row.code} style={styles.text}>{row.code} · {row.average?.toLocaleString('tr-TR',{ maximumFractionDigits:2 }) ?? '—'} / 5 · {row.count} değerlendirme{row.winner && ' · Birincilik önerisi'}</Text>)}
        </>}
      </View>}
      <Text style={styles.muted}>{statusLabels[data.phase]}{data.deadline && ` · Ortak bitiş ${date(data.deadline)}`}</Text>
      {data.publishedVersion != null && <Text style={styles.muted}>Yayındaki sürüm {data.publishedVersion}</Text>}
      <View style={styles.row}>{evaluationTotals(data).map(([label, amount]) =>
        <Text key={label} style={styles.text}>{label} {amount}</Text>)}</View>
      {!!data.reviewHoldAt && <Text style={styles.text}>Teknik bildirim açık. Sonuçları açıklamadan önce inceleyin.</Text>}
      {data.closing && <View>
        <Button secondary title="Kapanış değerlendirmesi" onPress={() => setCoverageOpen(!coverageOpen)}/>
        {coverageOpen && <>{pilotClosingLines(data.closing, data.pilotStats?.finished ?? 0).map(line => <Text key={line} style={styles.text}>{line}</Text>)}
        {data.closing.coverage.map(row => <Text key={row.code} style={styles.muted}>{row.code} · {row.count}/{row.target}</Text>)}</>}
      </View>}
      {data.highlight && <View>
        <Button secondary title="Öne çıkan metin önerisi" onPress={() => setHighlightOpen(!highlightOpen)}/>
        {highlightOpen && (data.highlight.reason ? <Text style={styles.text}>{data.highlight.reason}</Text> : <>
          <Text style={styles.muted}>{data.highlight.code} · {data.highlight.averageScore?.toLocaleString('tr-TR')} puan · {data.highlight.reviewCount} değerlendirme</Text>
          <Text style={styles.text}>{data.highlight.text}</Text>
          {!data.highlight.publicationAllowed && <Text style={styles.muted}>Yazarın geçerli yayım izni bulunmuyor.</Text>}
        </>)}
      </View>}
      {data.pilotStats && <View>{pilotEvaluationRates(data.pilotStats).map(([label, rate]) =>
        <Text key={label} style={styles.muted}>{label} · {rate}</Text>)}</View>}
      <View style={styles.row}>{data.actions.map(name => <Button key={name} secondary title={evaluationActions[name]}
        disabled={action.busy || resource.loading || (name === 'publish_highlight' && !data.highlight?.publicationAllowed)} onPress={() => prepare(name)}/>)}</View>
    </>}
    {!command?.assignment && form}
    <ErrorBox error={action.error}/>
    <View style={styles.row}>{(Object.keys(evaluationViews) as EvaluationView[]).map(key =>
      <Chip key={key} title={evaluationViews[key]} selected={view === key} onPress={() => changeView(key)}/>)}</View>
    <View accessibilityLabel={evaluationViews[view]}>
      <SectionHeading title={evaluationViews[view]}/>
      {group > 0 && <Button secondary title={`Grup ${group} · Bütün grupları göster`} onPress={() => changeView(view)}/>}
      {view === 'preview' && !!data?.versions.length && <View style={styles.row}>
        <Chip title="Son kesinleştirilen" selected={version === 0} onPress={() => { setVersion(0); setPage(1); }}/>
        {data.versions.map(entry => <Chip key={entry.version} title={`Sürüm ${entry.version}`} selected={version === entry.version}
          onPress={() => { setVersion(entry.version); setPage(1); }}/>)}
      </View>}
      <AdminLoadState {...resource} empty={data?.items.length === 0 ? 'Bu görünümde kayıt yok.' : undefined}/>
      {!resource.loading && data?.items.map((row, index) => {
        const detail = evaluationRow(view, row, labels, date);
        return <AdminEntry title={detail.title} key={row.assignment ?? row.code ?? `${row.group ?? row.kind}-${index}`}>
          {detail.lines.map((line, lineIndex) => <Text key={lineIndex} style={styles.text}>{line}</Text>)}
          {view === 'groups' && <Button secondary title="Grup istatistikleri" onPress={() => changeView('statistics', row.group)}/>}
          {item.reviewEnabled && ['moderation', 'assignments'].includes(view) && <View style={styles.row}>
            {moderationActions(row).map(name => <Button key={name} secondary title={evaluationActions[name]} disabled={action.busy}
              onPress={() => prepare(name, row.assignment)}/>)}
          </View>}
          {!!command?.assignment && command.assignment === row.assignment && form}
        </AdminEntry>;
      })}
      <AdminPager page={page} pages={data?.nextPage ?? page} busy={resource.loading || action.busy} change={setPage}/>
    </View>
  </View>;
}
