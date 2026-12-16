import { placementLabel, radarAxes, resultDate, resultNumber, resultScoreMax, resultStats, resultValue,
  trophyLabel, type PersonalResultApi, type ReadyPersonalResult } from './liveWritingPersonalResult';
import type { LiveWritingShareFields } from './liveWritingPrivacy.js';
import { plainResultTheme, resultShareFrame, resultThemes, type ResultShareAspect, type ResultThemeFiles, type ResultThemePlatform } from './liveWritingResultThemes.js';

export const exportFormats = {
  '9x16': { label: 'Hikâye', width: 1080, height: 1920 },
  '4x5': { label: 'Dikey gönderi', width: 1080, height: 1350 },
  '1x1': { label: 'Kare gönderi', width: 1080, height: 1080 },
  '16x9': { label: 'Yatay gönderi', width: 1920, height: 1080 },
} satisfies Record<ResultShareAspect, { label: string; width: number; height: number }>;
export const exportFormatEntries = Object.entries(exportFormats) as [ResultShareAspect, typeof exportFormats[ResultShareAspect]][];
export const exportThemeFrame = <T>(id: string, aspect: ResultShareAspect, assets: ResultThemeFiles<T>, platform?: ResultThemePlatform) =>
  resultShareFrame(id, aspect, assets) ?? (platform ? assets[id]?.[platform]?.still : undefined);
export const exportThemeOptions = <T>(aspect: ResultShareAspect, assets: ResultThemeFiles<T>, platform?: ResultThemePlatform) =>
  resultThemes.filter(theme => theme.id === plainResultTheme || exportThemeFrame(theme.id, aspect, assets, platform) != null);
export const exportTheme = <T>(id: string | undefined, aspect: ResultShareAspect, assets: ResultThemeFiles<T>, platform?: ResultThemePlatform) =>
  exportThemeOptions(aspect, assets, platform).find(theme => theme.id === id) ?? resultThemes[0]!;

export const keepsakeDescription = 'Sosyal medyada paylaşabileceğin PNG’de yalnızca seçtiğin bilgiler yer alır. İndirdiğin veya yayımladığın görseller uzaktan geri alınamaz.';
export const identityWarning = 'Kullanıcı adın, kupan, derecen, ölçüt başarıların veya tanınabilir bir alıntı kimliğini açığa çıkarabilir.';
export const personalDescription = 'Orijinal metnin, egzersizin ve görünür geri bildirimlerin cihazına özel PNG dosyaları olarak kaydedilir. Bu dosyaları başkalarına gönderirsen kişisel bilgilerin de paylaşılabilir.';
export const staleExport = 'Sonuç veya paylaşım izinleri değişti. Güncel sonucu açıp önizlemeyi yeniden hazırla.';
export const exportError = 'PNG hazırlanamadı. Yeniden deneyebilirsin.';

type Axis = ReturnType<typeof radarAxes>[number];
type Block = { heading?: string; paragraphs: string[]; radar?: Axis[] };
export type PngArtwork = { source: string; focal: [number, number]; scrim: number };
export type PngInput = { artwork?: PngArtwork } & (
  | { type: 'keepsake'; aspect: ResultShareAspect; width: number; height: number; dark: boolean; contest: boolean;
      heading?: string; details: string[]; stats: string[]; highlights: string[]; trophy?: keyof typeof trophyLabel;
      excerpt?: string; radar: Axis[] }
  | { type: 'personal'; dark: boolean; heading: string; edition: string; blocks: Block[] });

export function keepsakeDescriptionForScreenReader(input: PngInput) {
  if (input.type === 'personal') return '';
  return [input.heading, ...input.details, ...input.stats, ...input.highlights, input.excerpt,
    ...input.radar.map(axis => `${axis.label} ${resultValue(axis.score)}`)].filter(Boolean).join('. ');
}

export function keepsakeInput(fields: LiveWritingShareFields, aspect: ResultShareAspect, dark: boolean, contest: boolean): PngInput {
  const event = fields.event;
  const trophy = fields.awards?.[0]?.trophy;
  const context = fields.awardContext;
  return { type: 'keepsake', aspect, ...exportFormats[aspect], dark, contest, heading: event?.name,
    details: [event && `${String(event.number).padStart(2, '0')}. ${contest ? 'Yarışma' : 'Buluşma'}${event.beta ? ' · Beta' : ''}`,
      fields.beta && 'Beta', fields.date && resultDate(fields.date, fields.timeZone), fields.username].filter((line): line is string => !!line),
    stats: [fields.words == null ? '' : `${resultValue(fields.words)} kelime`, fields.readers == null ? '' : `${resultValue(fields.readers)} okur`,
      fields.feedbackCount == null ? '' : `${resultValue(fields.feedbackCount)} geri bildirim`].filter(Boolean),
    highlights: [fields.rank && placementLabel(fields.rank), context && [context.sessionNumber && `${context.sessionNumber}. Oturum`,
      context.showGroup !== false && `Grup ${context.group}`].filter(Boolean).join(' · '), trophy && trophyLabel[trophy],
      ...(fields.criterionAwards ?? []).map(row => row.title), fields.score == null ? '' : `${resultValue(fields.score)} / ${fields.scoreMax ?? resultScoreMax} · Kişisel ortalama`]
      .filter((line): line is string => !!line),
    trophy, excerpt: fields.excerpt, radar: fields.radar ? radarAxes(fields.radar) : [],
  };
}

export function personalInput(result: ReadyPersonalResult, dark: boolean, created: string): PngInput {
  const exercise = result.exercise;
  const competition = result.competition;
  const { evaluation, activity, development, event } = result;
  return { type: 'personal', dark, heading: event.name,
    edition: `${resultNumber(event)}${event.beta ? ' · Beta' : ''}${event.organizationKind === 'contest' ? ` · Oturum ${event.sessionNumber ?? 1}` : ''} · ${resultDate(event.startsAt, event.timeZone)}\nKişisel sonuç v${result.version} · Oluşturulma ${resultDate(created, event.timeZone)}`,
    blocks: [
      { heading: 'Kişisel özet', paragraphs: [resultStats(result).map(stat => `${resultValue(stat.value)} ${stat.label.toLocaleLowerCase('tr-TR')}`).join(' · '),
        `${activity.read} okuma · ${activity.feedbackGiven} verilen geri bildirim · ${activity.lateReceived} geç geri bildirim`,
        ...(evaluation.averageScore == null ? [] : [`${resultValue(evaluation.averageScore)} / ${evaluation.scoreMax ?? resultScoreMax} · ${evaluation.reviewCount} değerlendirme`]),
        ...(competition?.placement ? [placementLabel(competition.placement)] : []),
        ...(competition?.awards ?? []).filter(award => award.valid && competition?.awardState === 'approved').map(award => award.title)],
        radar: radarAxes(development.radar) },
      ...(exercise ? [{ heading: 'Yazı egzersizi', paragraphs: [exercise.title, exercise.prompt, exercise.constraints, exercise.hint,
        ...(exercise.examples ?? [])].filter((line): line is string => !!line) }] : []),
      { heading: 'Orijinal metin', paragraphs: [result.text] },
      { heading: 'Okur geri bildirimleri', paragraphs: result.feedback.length ? result.feedback.flatMap((row, i) => [
        `${i + 1}. geri bildirim${row.kind === 'late' ? ' · Geç' : ''}`,
        ...(row.feedbackParts ? [row.feedbackParts.liked && `Beğenilen noktalar\n${row.feedbackParts.liked}`,
          row.feedbackParts.improve && `Geliştirme önerileri\n${row.feedbackParts.improve}`].filter((part): part is string => !!part) : [row.text]),
      ]) : ['Bu sonuçta yazılı geri bildirim bulunmuyor.'] },
    ],
  };
}

export function exportFileName(event: ReadyPersonalResult['event'], fields?: LiveWritingShareFields) {
  if (fields && !fields.event) return 'etkinlik-hatirasi';
  const organization = event.organizationKind === 'contest' ? 'kalem-ustalari' : 'birlikte-yaziyoruz';
  const number = String(event.seriesNumber ?? event.eventNumber).padStart(2, '0');
  const rank = fields?.rank;
  const context = rank ? `${rank.sessionNumber ? `oturum-${rank.sessionNumber}-` : ''}${rank.showGroup === false ? '' : `grup-${rank.group}-`}${rank.place}-sira` : 'hatira';
  return `${organization}-${number}-${fields ? context : 'kisisel-sonuc'}`;
}

export type ExportActions = { result: ReadyPersonalResult; api: PersonalResultApi; allowed: () => boolean; refresh: () => void };
export type ExportFile = { name: string; url: string; width: number; height: number };
export type PngRenderer = (input: PngInput, name: string, guard: () => void) => Promise<ExportFile[]>;
export type ExportDelivery = {
  manualPages?: boolean;
  render: PngRenderer; release: (files: ExportFile[]) => void;
  canShare: (file: ExportFile) => boolean;
  download: (files: ExportFile[], verify: () => Promise<void>, guard: () => void) => Promise<string | void>;
  share: (file: ExportFile, verify: () => Promise<void>) => Promise<void>;
};
