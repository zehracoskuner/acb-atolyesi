import { useState } from 'react';
import { Text, View } from 'react-native';
import {
  liveEventDate as eventDate, liveParticipationBody, liveParticipationForm, liveParticipationSettings,
} from '../../../shared/liveWritingAdmin';
import {
  participationActions, participationAdminActions, participationLabels, participationStatLabels,
  type AdminParticipantPage, type ParticipationAdminAction, type ParticipationStats,
} from '../../../shared/liveWritingEvents.js';
import { api } from '../api';
import { Button, Chip, ErrorBox, Field, SearchField, SectionHeading, useUI } from '../ui';
import { useResource } from '../useResource';
import { AdminEntry, AdminLoadState, AdminPager, AdminRefresh, useAdminAction } from './AdminShared';
import { mobileLiveEventsPath, type LiveCatalog, type LiveEvent } from './AdminLiveWritingForms';

export function MobileParticipationOverview({ item, catalog }: { item: LiveEvent; catalog: LiveCatalog }) {
  const { styles } = useUI();
  const { stats, preview, timeZone } = item;
  if (!stats || !preview) return null;
  const date = (value: string | null) => value ? eventDate(value, timeZone) : '—';
  return <>
    <View style={styles.card}>
      <SectionHeading title="Katılım istatistikleri"/>
      {Object.entries(participationStatLabels).map(([key, label]) => {
        const value = stats[key as keyof ParticipationStats];
        return value == null ? null : <Text key={key} style={styles.text}>{label} · {value}</Text>;
      })}
      <Text style={styles.text}>Tahmini grup sayısı · {stats.estimatedGroups.length}</Text>
      {stats.estimatedGroups.length > 0 && <Text style={styles.text}>Tahmini dağılım · {stats.estimatedGroups.join(' + ')}</Text>}
      {stats.belowRecommendedMinimum && <Text style={styles.muted}>En az {stats.recommendedMinimum} katılımcı önerilir.</Text>}
    </View>
    <View style={styles.card}>
      <SectionHeading title="Duyuru önizlemesi" detail="ACB Atölyesi · Sabitlenmiş etkinlik"/>
      <SectionHeading title={preview.name} detail={catalog.eventTypes[preview.type]}/>
      <Text style={styles.text}>{preview.shortDescription}</Text>
      {!!preview.description && <Text style={styles.text}>{preview.description}</Text>}
      {(preview.category || preview.level) && <Text style={styles.text}>
        {[preview.category && catalog.categories[preview.category], preview.level && catalog.levels[preview.level]].filter(Boolean).join(' · ')}
      </Text>}
      <Text style={styles.text}>{date(preview.startsAt)} · {preview.timeZone}</Text>
      <Text style={styles.text}>{preview.writingMinutes} dk yazma · {preview.reviewMinutes} dk değerlendirme · Yaklaşık {preview.estimatedMinutes} dk</Text>
      <Text style={styles.text}>{preview.activeApplications} yazar katılmak istiyor · {preview.capacity} kişilik kontenjan · {preview.waitlisted} yedek</Text>
      <Text style={styles.text}>{preview.approved ? 'Etkinlik kesinleşti' : 'Yönetici onayı bekleniyor'} · {preview.registration.open ? 'Başvuru açık' : 'Başvuru kapalı'}</Text>
      <Text style={styles.text}>Son başvuru · {date(preview.registration.closesAt)}</Text>
      {preview.registration.priorityUntil && <Text style={styles.text}>Öncelikli davet süresi · {date(preview.registration.priorityUntil)}</Text>}
      {!item.automaticFlow && <><Text style={styles.text}>Kesin katılım doğrulaması · {date(preview.confirmation.opensAt)} – {date(preview.confirmation.closesAt)}</Text>
        <Text style={styles.text}>Yer teklifi süresi · {preview.confirmation.offerMinutes ?? '—'} dk</Text></>}
      <Button secondary disabled title={participationActions[preview.registration.full ? 'join_waitlist' : 'join']} onPress={() => {}}/>
    </View>
  </>;
}

export function MobileParticipantList({ item }: { item: LiveEvent }) {
  const { styles } = useUI();
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const { data, ...state } = useResource<AdminParticipantPage>(
    `${mobileLiveEventsPath}/${item._id}/participants?page=${page}&status=${status}&search=${encodeURIComponent(search)}`,
  );
  const date = (value: string) => eventDate(value, item.timeZone);
  return <View style={styles.card}>
    <SectionHeading title="Katılımcılar ve yedek liste" detail={data ? `${data.total} kayıt` : undefined}/>
    <SearchField value={input} onChangeText={setInput} placeholder="Kullanıcı adı veya kimliği"/>
    <View style={styles.row}>
      <Button secondary title="Ara" onPress={() => { setSearch(input.trim()); setPage(1); }}/>
      <AdminRefresh onPress={state.reload} busy={state.loading}/>
    </View>
    <View style={styles.row}>
      {Object.entries({ '': 'Tümü', ...participationLabels }).map(([key, label]) =>
        <Chip key={key} title={label} selected={key === status} onPress={() => { setStatus(key); setPage(1); }}/>)}
    </View>
    <AdminLoadState {...state} empty={data?.items.length === 0 ? 'Bu filtrede katılımcı bulunmuyor.' : undefined}/>
    {data?.items.map(row => <AdminEntry key={row.userId} title={row.username ?? 'Hesap'} detail={row.userId}>
      <Text style={styles.text}>{participationLabels[row.status]} · Sıra {row.queueOrder}</Text>
      <Text style={styles.muted}>{row.joinCount > 1 ? 'Yeniden katıldı' : 'İlk başvuru'} · {date(row.requestedAt)}</Text>
      {row.confirmedAt && <Text style={styles.muted}>Onay · {date(row.confirmedAt)}</Text>}
      {row.status === 'offered' && row.offerExpiresAt && <Text style={styles.muted}>Son kabul · {date(row.offerExpiresAt)}</Text>}
      {row.attendance && <Text style={styles.muted}>{row.attendance.kind === 'late' ? 'Geç giriş' : 'Zamanında giriş'} · {date(row.attendance.at)}</Text>}
      {row.attendanceStatus === 'no_show' && <Text style={styles.muted}>Gelmedi</Text>}
      <Text style={styles.muted}>Son değişiklik · {date(row.statusChangedAt)}</Text>
    </AdminEntry>)}
    <AdminPager page={page} pages={data?.pages ?? 1} busy={state.loading} change={setPage}/>
  </View>;
}

export function MobileParticipationControls({ item, refresh, followUp, saved }: {
  item: LiveEvent; refresh: () => void; followUp: () => void; saved: (id: string) => Promise<void>;
}) {
  const { styles } = useUI();
  const work = useAdminAction();
  const [action, setAction] = useState<ParticipationAdminAction>();
  const [form, setForm] = useState(() => liveParticipationForm(item));
  const [reason, setReason] = useState('');
  const fields = action === 'capacity' ? { capacity: 'Yeni kontenjan' }
    : action === 'registration_deadline' ? { registrationClosesAt: `Yeni son başvuru · ${item.timeZone}` }
      : action === 'confirmation' ? {
        opensAt: `Doğrulama başlangıcı · ${item.timeZone}`, closesAt: `Son onay · ${item.timeZone}`,
        offerMinutes: 'Yer teklifi (dk)', priorityMinutes: 'Öncelikli davet (dk)',
      } : {};
  const controls: ParticipationAdminAction[] = [
    ...(item.canManageParticipation ? liveParticipationSettings.filter(action => !item.automaticFlow || action !== 'confirmation') : []),
    ...(item.followUpFrom && item.status === 'draft' ? ['prepare_invitations' as const] : []),
  ];
  return <View style={styles.card}>
    <SectionHeading title="Katılım yönetimi"/>
    {item.followUpFrom && <Text style={styles.text}>Hazırlanan öncelikli davet · {item.preparedInvitations}</Text>}
    <View style={styles.row}>
      {controls.map(value => <Button secondary key={value} title={participationAdminActions[value]} disabled={work.busy}
        onPress={() => { setForm(liveParticipationForm(item)); setReason(''); setAction(value); }}/>)}
      {item.announcedAt && <Button secondary title="Yedekler için yeni taslak" onPress={followUp}/>}
      <AdminRefresh onPress={refresh} busy={work.busy}/>
    </View>
    {action && <>
      <SectionHeading title={participationAdminActions[action]}/>
      {action === 'prepare_invitations' && <Text style={styles.muted}>Kaynak etkinliğin güncel yedekleri öncelikli başvuru hakkı alır.</Text>}
      {Object.entries(fields).map(([key, label]) => {
        const field = key as keyof typeof form;
        const numeric = key === 'capacity' || key.endsWith('Minutes');
        return <Field key={key} label={label} value={form[field]} keyboardType={numeric ? 'number-pad' : 'default'}
          placeholder={numeric ? undefined : 'YYYY-AA-GG SS:DD'} editable={!work.busy}
          onChangeText={value => setForm(current => ({ ...current, [field]: value }))}/>;
      })}
      {(!item.automaticFlow || action === 'prepare_invitations') && <Field label="İşlem gerekçesi" value={reason} onChangeText={setReason} maxLength={500} multiline editable={!work.busy}/>}
      <View style={styles.row}>
        <Button secondary title="Vazgeç" disabled={work.busy} onPress={() => setAction(undefined)}/>
        <Button title="İşlemi onayla" disabled={(!item.automaticFlow || action === 'prepare_invitations') && !reason.trim()} busy={work.busy} onPress={() => void work.run(async () => {
          const endpoint = action === 'prepare_invitations' ? 'invitations' : 'participation';
          await api(`${mobileLiveEventsPath}/${item._id}/${endpoint}`, 'POST', liveParticipationBody(action, item.revision, reason, form));
          await saved(item._id);
          setAction(undefined);
        })}/>
      </View>
    </>}
    <ErrorBox error={work.error}/>
  </View>;
}
