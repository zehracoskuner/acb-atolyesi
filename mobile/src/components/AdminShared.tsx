import { useState, type ReactNode } from 'react';
import { Alert, Image, Linking, Text, useWindowDimensions, View } from 'react-native';
import RenderHTML from 'react-native-render-html';
import { normalizeMediaItem } from '../../../shared/chapterMedia.js';
import { activeAccountId } from '../api';
import { useSession } from '../session';
import type { User } from '../types';
import { useResource } from '../useResource';
import { Button, ErrorBox, fonts, Loading, TextAction, useAction, useUI } from '../ui';

export type AdminPageMeta = { toplam: number; sayfa: number; toplamSayfa: number };
export type ItemPage<T> = { items: T[]; pagination: { page: number; totalPages: number } };
export const characterAdminPath = '/admin/characters-online';
export type AdminChapterContent = { _id?: string; title?: string; content?: string; chapters?: AdminChapterContent[];
  media?: { type: string; url: string; caption?: string }[] };

export function AdminAccess({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const { styles } = useUI();
  const access = useResource<{ user: User }>(user?.role === 'admin' ? '/auth/me' : null);

  if (user?.role !== 'admin') return <Text style={styles.text}>Yönetici yetkisi gerekiyor.</Text>;
  if (access.error) return <ErrorBox error={access.error} retry={access.reload}/>;
  if (access.loading || !access.data) return <Loading/>;
  if (access.data.user.role !== 'admin' || access.data.user._id !== user._id) {
    return <Text style={styles.text}>Yönetici yetkisi gerekiyor.</Text>;
  }
  return children;
}

export function AdminLoadState({ loading, error, reload, empty }: {
  loading: boolean; error: unknown; reload: () => void; empty?: string;
}) {
  const { styles } = useUI();
  if (error) return <ErrorBox error={error} retry={reload}/>;
  if (loading) return <Loading/>;
  return empty ? <Text style={styles.muted}>{empty}</Text> : null;
}

export function AdminEntry({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  const { styles, colors } = useUI();
  return <View style={{ gap: 8, paddingVertical: 14, borderBottomWidth: 1, borderColor: colors.line }}>
    <Text style={[styles.text, { fontFamily: fonts.semibold }]}>{title}</Text>
    {!!detail && <Text style={styles.muted}>{detail}</Text>}
    {children}
  </View>;
}

export function AdminPager({ page, pages, busy, change }: { page: number; pages: number; busy?: boolean; change: (page: number) => void }) {
  const { styles } = useUI();
  if (page <= 1 && pages <= 1) return null;
  return <View style={styles.row}>
    <Button secondary title="Önceki" disabled={busy || page <= 1} onPress={() => change(page - 1)}/>
    <Text style={styles.muted}>Sayfa {page}{pages >= page ? ` / ${pages}` : ''}</Text>
    <Button secondary title="Sonraki" disabled={busy || page >= pages} onPress={() => change(page + 1)}/>
  </View>;
}

export function AdminRefresh({ onPress, busy }: { onPress: () => void; busy?: boolean }) {
  return <TextAction title="Yenile" icon="refresh-outline" onPress={onPress} disabled={busy}/>;
}

export function AdminChapterPreview({ item }: { item: AdminChapterContent }) {
  const { width } = useWindowDimensions();
  const { colors, styles } = useUI();
  return <>
    {!!item.title && <Text style={styles.text}>{item.title}</Text>}
    {!!item.content && <RenderHTML contentWidth={Math.min(width, 680) - 40} source={{ html: item.content }}
      baseStyle={{ color: colors.ink, fontSize: 16 }} ignoredDomTags={['script', 'iframe', 'img']}
      renderersProps={{ a: { onPress: () => {} } }}/>}
    {item.media?.map((media, index) => <ReviewMedia key={`${media.url}:${index}`} media={media}/>)}
    {item.chapters?.map((chapter, index) => <AdminChapterPreview key={chapter._id || index} item={chapter}/>)}
  </>;
}

function ReviewMedia({ media }: { media: NonNullable<AdminChapterContent['media']>[number] }) {
  const { styles } = useUI();
  const action = useAction();
  const [visible, setVisible] = useState(false);
  const [imageError, setImageError] = useState(false);
  let item: ReturnType<typeof normalizeMediaItem>;
  try { item = normalizeMediaItem(media); } catch { item = undefined; }
  if (!item) return <Text style={styles.muted}>Medya bağlantısı açılamıyor.</Text>;
  return <>
    {item.type === 'image' ? <>
      <TextAction title={visible ? 'Ekli görseli kapat' : 'Ekli görseli göster'} onPress={() => { setVisible(!visible); setImageError(false); }}/>
      {visible && (imageError ? <Text style={styles.muted}>Görsel açılamadı.</Text> : <Image source={{ uri: item.url }}
        accessibilityLabel={item.caption || 'Bölüme ekli görsel'} resizeMode="contain" onError={() => setImageError(true)} style={{ width: '100%', height: 260 }}/>) }
    </> : <TextAction title={item.type === 'youtube' ? 'YouTube’da aç' : 'Spotify’da aç'} onPress={() => action.run(() => Linking.openURL(item.url))}/>}
    {!!item.caption && <Text style={styles.muted}>{item.caption}</Text>}
    <ErrorBox error={action.error}/>
  </>;
}

export function useAdminAction() {
  const account = useSession().user?._id;
  const action = useAction();
  const run = (work: () => Promise<unknown>) => action.run(async () => {
    if (account && account === activeAccountId()) await work();
  });
  const confirm = (title: string, message: string, work: () => Promise<unknown>) => {
    Alert.alert(title, message, [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Onayla', onPress: () => { void run(work); } },
    ]);
  };
  return { ...action, run, confirm };
}
