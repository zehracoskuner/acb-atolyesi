import type { ReactNode } from 'react';
import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import type { Work } from '../types';
import { radii, spacing, Title, typography, useUI } from '../ui';
import { BookCover } from './BookCover';

export function WorkMasthead({ work, meta, coverActions, onCoverPress, coverBusy, coverExpanded, compact }: {
  work: Work;
  meta?: ReactNode;
  coverActions?: ReactNode;
  onCoverPress?: () => void;
  coverBusy?: boolean;
  coverExpanded?: boolean;
  compact?: boolean;
}) {
  const { colors } = useUI();
  const { width } = useWindowDimensions();
  const coverWidth = compact ? Math.min(136, Math.max(98, Math.round(width * .30))) : Math.min(200, Math.max(130, Math.round(width * .47)));
  const cover = <View style={{ borderRadius: 5, boxShadow: '0px 9px 22px rgba(0, 0, 0, 0.26)' }}><BookCover work={work} width={coverWidth}/></View>;
  return <View style={{ gap: 16 }}>
    <View style={{ overflow: 'hidden', alignItems: 'center', paddingTop: compact ? 12 : 22, paddingBottom: compact ? 13 : 24, backgroundColor: colors.surfaceSecondary, borderRadius: radii.panel }}>
      <View pointerEvents="none" style={{ position: 'absolute', width: '100%', height: 58, bottom: 0, backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.divider }}/>
      {onCoverPress ? <Pressable accessibilityRole="button" accessibilityLabel="Kapak seçenekleri"
        accessibilityState={{ disabled: coverBusy, busy: coverBusy, expanded: coverExpanded }}
        disabled={coverBusy} onPress={onCoverPress} style={({ pressed }) => ({ opacity: coverBusy || pressed ? .68 : 1 })}>{cover}</Pressable> : cover}
    </View>
    {coverActions}
    <View style={{ gap: 4 }}>
      <Title>{work.title}</Title>
      {meta}
    </View>
  </View>;
}

export function PublishedLabel() {
  return <WorkStatus status="published"/>;
}

export function WorkStatus({ status }: { status?: string }) {
  const { colors } = useUI();
  const labels: Record<string, string> = { published: 'Yayında', draft: 'Taslak', archived: 'Arşivde', pending_review: 'İncelemede', rejected: 'Düzeltme istendi' };
  if (!status || !labels[status]) return null;
  const statusColors: Record<string, [string, string]> = {
    published: [colors.success, colors.successSurface],
    pending_review: [colors.warning, colors.warningSurface],
    rejected: [colors.error, colors.errorSurface],
  };
  const [color, backgroundColor] = statusColors[status] ?? [colors.textSecondary, colors.surfaceSecondary];
  return <Text style={[typography.metadata, { color, backgroundColor, alignSelf: 'flex-start',
    borderRadius: radii.small, paddingHorizontal: spacing.group, paddingVertical: 3 }]}>{labels[status]}</Text>;
}
