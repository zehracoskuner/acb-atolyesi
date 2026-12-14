import { liveWritingEventLabel } from '../services/liveWritingNumbers.js';

const trophies = {
  1: { trophy: 'gold', trophyLabel: 'Altın kupa', placement: 'Birincisi' },
  2: { trophy: 'silver', trophyLabel: 'Gümüş kupa', placement: 'İkincisi' },
  3: { trophy: 'bronze', trophyLabel: 'Bronz kupa', placement: 'Üçüncüsü' },
};

export const criterionTitles = {
  exercise_fit: 'Egzersize uygunluk birincisi',
  originality: 'Özgünlük ve yaratıcılık birincisi',
  style: 'Anlatım ve üslup birincisi',
  reader_impact: 'Okur üzerindeki etki birincisi',
};

export const identityLinkNotice = 'Başarını veya metnini profilinde paylaşırsan etkinlikteki anonim kimliğin anlaşılabilir.';
export const maxPinnedAchievements = 3;

export function achievementDisplay(event, kind, group) {
  const groupLabel = event.reviewGroupCount > 1 ? `Grup ${group}` : null;
  if (Object.hasOwn(criterionTitles, kind)) return { title: event.organizationKind
    ? [liveWritingEventLabel(event), groupLabel, criterionTitles[kind]].filter(Boolean).join(' ') : criterionTitles[kind], criterion: kind, groupLabel };
  const rank = Number(kind.slice(5));
  const { trophy, trophyLabel, placement } = trophies[rank];
  return { title: [liveWritingEventLabel(event), groupLabel, placement].filter(Boolean).join(' '), rank, trophy,
    trophyLabel:event.contestPolicy ? 'Kalem Ustaları kupası' : trophyLabel, groupLabel };
}
