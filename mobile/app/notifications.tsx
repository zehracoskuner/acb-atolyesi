import { useState } from 'react';
import { router } from 'expo-router';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { MemberGate } from '../src/components/MemberGate';
import { api } from '../src/api';
import { describeNotice, noticeDate, noticeDestination, type InboxNotice } from '../src/notificationInbox';
import { useResource } from '../src/useResource';
import { Empty, ErrorBox, fonts, Loading, Page, Segments, TextAction, Title, useAction, useUI } from '../src/ui';

const filters = [{ value: 'all', label: 'Tümü' }, { value: 'unread', label: 'Okunmamış' }];

function NoticeRow({ notice, open, disabled }: { notice: InboxNotice; open: () => void; disabled: boolean }) {
  const { colors, styles } = useUI();
  const [failed, setFailed] = useState<string>();
  const { actor, label, icon, message, context, preview } = describeNotice(notice);
  const uri = notice.unavailable ? undefined : notice.sender?.avatarUrl?.trim();
  const hasImage = !!uri && failed !== uri;
  const destination = noticeDestination(notice);
  const text = [actor, message].filter(Boolean).join(' ');
  const date = noticeDate(notice.createdAt);
  return <Pressable accessibilityRole="button" accessibilityLabel={`${notice.read ? '' : 'Yeni bildirim: '}${text}`}
    accessibilityHint={[label, context, preview, date, destination ? 'İçeriği aç' : notice.read ? '' : 'Okundu olarak işaretle'].filter(Boolean).join('. ')}
    accessibilityState={{ disabled }} disabled={disabled} onPress={open} style={({ pressed }) => [layout.row, {
      backgroundColor: pressed ? colors.pressedSurface : notice.read ? colors.background : colors.surfaceSecondary, borderColor: colors.divider,
    }]}>
    <View style={layout.identity} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {hasImage ? <>
        <Image source={{ uri }} style={layout.avatar} onError={() => setFailed(uri)} accessibilityIgnoresInvertColors/>
        <View style={[layout.badge, { backgroundColor: colors.surfaceRaised, borderColor: colors.border }]}><Ionicons name={icon} size={11} color={colors.iconPrimary}/></View>
      </> : <View style={[layout.avatar, layout.symbol, { backgroundColor: colors.surface, borderColor: colors.border }]}><Ionicons name={icon} size={21} color={colors.iconSecondary}/></View>}
    </View>
    <View style={layout.message}>
      <View style={layout.detail}>
        <Text style={[styles.metadata, { color: colors.accentSecondary }]}>{label}</Text>
        {!!date && <Text style={styles.metadata}>{date}</Text>}
        {!notice.read && <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: colors.accent }}/>}
      </View>
      <Text style={styles.text}>{actor ? <><Text style={{ fontFamily: fonts.semibold }}>{actor}</Text>{' '}</> : null}{message}</Text>
      {!!context && <Text style={[styles.text, { fontFamily: fonts.semibold }]}>{context}</Text>}
      {!!preview && <Text numberOfLines={3} style={[styles.muted, { borderLeftWidth: 2, borderColor: colors.divider, paddingLeft: 8 }]}>{preview}</Text>}
    </View>
  </Pressable>;
}

function NotificationsRoute() {
  const { styles } = useUI();
  const [filter, setFilter] = useState('all');
  const unread = filter === 'unread';
  const resource = useResource<{ items: InboxNotice[]; unreadCount: number }>(`/notifications?limit=100${unread ? '&unread=1' : ''}`);
  const action = useAction();
  const unreadCount = resource.data?.unreadCount;
  function markAll() {
    void action.run(async () => {
      await api('/notifications/read-all', 'PATCH', {});
      resource.setData(data => data && ({ items: unread ? [] : data.items.map(notice => ({ ...notice, read: true })), unreadCount: 0 }));
      await resource.reload();
    });
  }
  function open(notice: InboxNotice) {
    void action.run(async () => {
      if (!notice.read) {
        await api(`/notifications/${notice._id}/read`, 'PATCH', {});
        resource.setData(data => data && ({
          items: unread ? data.items.filter(item => item._id !== notice._id) : data.items.map(item => item._id === notice._id ? { ...item, read: true } : item),
          unreadCount: Math.max(0, data.unreadCount - 1),
        }));
      }
      const destination = noticeDestination(notice);
      if (destination) router.push(destination);
      else if (!notice.read && unread) await resource.reload();
    });
  }
  return <Page contentStyle={{ gap: 10 }}>
    <Title>Bildirimler</Title>
    {!!unreadCount && <View style={layout.inboxActions}>
      <Text accessibilityLiveRegion="polite" style={styles.muted}>{unreadCount} okunmamış</Text>
      <TextAction title="Tümünü okundu olarak işaretle" disabled={action.busy} icon="checkmark-done-outline" onPress={markAll}/>
    </View>}
    <Segments options={filters} value={filter} onChange={value => { if (!action.busy) setFilter(value); }}/>
    {!resource.data && resource.loading && <Loading/>}
    <ErrorBox error={resource.error} retry={resource.reload}/><ErrorBox error={action.error}/>
    {resource.data && <View>{resource.data.items.map(notice => <NoticeRow key={notice._id} notice={notice} open={() => open(notice)} disabled={action.busy || notice.read && !noticeDestination(notice)}/>)}</View>}
    {resource.data?.items.length === 0 && !resource.error && <Empty title={unread ? 'Okunmamış bildirim yok.' : 'Henüz bildirim yok.'}/>}
    {!!resource.data?.items.length && <Text style={styles.muted}>Bildirimler 90 gün sonra otomatik silinir.</Text>}
  </Page>;
}

const layout = StyleSheet.create({
  row: { flexDirection: 'row', gap: 12, paddingVertical: 11, paddingHorizontal: 9, borderBottomWidth: StyleSheet.hairlineWidth },
  identity: { width: 42, alignSelf: 'flex-start' },
  avatar: { width: 42, height: 42, borderRadius: 21 },
  symbol: { alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
  badge: { position: 'absolute', bottom: -2, right: -3, width: 19, height: 19, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  message: { flex: 1, gap: 2 },
  detail: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 8 },
  inboxActions: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', columnGap: 10 },
});

export default function Notifications() { return <MemberGate title="Bildirimler"><NotificationsRoute/></MemberGate>; }
