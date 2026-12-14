import { Image, Pressable, Text, View } from 'react-native';
import type { Comment } from '../types';
import { fonts } from '../ui';

type CommentColors = { ink: string; soft: string; muted: string };
export function CommentAuthor({ item, colors, nested, edited, onProfile }: { item: Comment; colors: CommentColors; nested?: boolean; edited?: boolean; onProfile: (id: string) => void }) {
  const name = item.author?.kullaniciAdi || 'Okuyucu';
  const uri = item.author?.avatarUrl;
  const date = item.createdAt ? new Date(item.createdAt) : null;
  const time = date && Number.isFinite(+date) ? new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'short', ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) }).format(date) : '';
  const size = nested ? 28 : 34;
  const avatar = { width: size, height: size, borderRadius: size / 2 };
  return <Pressable accessibilityRole="button" accessibilityLabel={`${name} profili`} disabled={!item.author?._id}
    onPress={() => item.author?._id && onProfile(item.author._id)} style={({ pressed }) => ({ minHeight: 48, flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 9, opacity: pressed ? .65 : 1 })}>
    {uri ? <Image source={{ uri }} style={avatar} accessibilityIgnoresInvertColors/> : <View style={{ ...avatar, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.soft }}>
      <Text style={{ fontFamily: fonts.medium, color: colors.ink, fontSize: 12 }}>{name.slice(0, 1).toLocaleUpperCase('tr-TR')}</Text>
    </View>}
    <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap' }}>
      <Text style={{ fontFamily: fonts.semibold, color: colors.ink, flexShrink: 1, marginRight: 5 }}>{name}</Text>
      {!!(time || edited) && <Text style={{ fontFamily: fonts.body, color: colors.muted, fontSize: 12 }}>· {[time, edited && 'düzenlendi'].filter(Boolean).join(' · ')}</Text>}
    </View>
  </Pressable>;
}
