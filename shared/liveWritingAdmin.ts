import type { MeetupBetaProgress } from './liveWritingOrganization.js';

export const liveScheduleFields = {
  startsAt: 'Etkinlik başlangıcı', registrationOpensAt: 'Katılım isteklerinin başlangıcı',
  registrationClosesAt: 'Katılım isteklerinin bitişi',
};

export const workshopAdminSections = {
  session: 'Canlı oturum',
  participation: 'Katılımcılar',
  appearance: 'Egzersiz, tema ve ayarlar',
  results: 'Sonuçlar',
  records: 'Kayıtlar ve yetkiler',
  deletion: 'Yedek ve silme',
};

export function localEventTime(value: string | undefined, timeZone: string) {
  if (!value) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(value));
  const date = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${date.year}-${date.month}-${date.day}T${date.hour}:${date.minute}`;
}

export function liveEventDate(value: string | null | undefined, timeZone: string) {
  const date = value ? new Date(value) : null;
  if (!date || !Number.isFinite(date.getTime())) return '—';
  return new Intl.DateTimeFormat('tr-TR', { timeZone, year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

export const liveParticipationSettings = ['capacity', 'admit_waitlist', 'registration_deadline', 'close_registration', 'confirmation'] as const;

export function liveParticipationForm(item: {
  timeZone: string; registrationClosesAt: string; settings: Record<string, number | boolean>;
  confirmation?: { opensAt: string; closesAt: string; offerMinutes: number; priorityMinutes: number };
}) {
  return {
    capacity: String(item.settings.totalCapacity),
    registrationClosesAt: localEventTime(item.registrationClosesAt, item.timeZone),
    opensAt: localEventTime(item.confirmation?.opensAt, item.timeZone),
    closesAt: localEventTime(item.confirmation?.closesAt, item.timeZone),
    offerMinutes: String(item.confirmation?.offerMinutes ?? 30),
    priorityMinutes: String(item.confirmation?.priorityMinutes ?? 60),
  };
}

export function liveParticipationBody(action: string, revision: number, reason: string, form: ReturnType<typeof liveParticipationForm>) {
  const base = { action, revision, reason };
  if (action === 'capacity') return { ...base, capacity: Number(form.capacity) };
  if (action === 'registration_deadline') return { ...base, registrationClosesAt: form.registrationClosesAt.trim().replace(' ', 'T') };
  if (action === 'confirmation') return { ...base, confirmation: {
    opensAt: form.opensAt.trim().replace(' ', 'T'), closesAt: form.closesAt.trim().replace(' ', 'T'),
    offerMinutes: Number(form.offerMinutes), priorityMinutes: Number(form.priorityMinutes),
  } };
  return base;
}

export function filterLiveExercises<T extends { title: string; category: string; level: string; duration: number | string; recommended?: boolean }>(
  exercises: readonly T[], { query = '', category = '', level = '', duration = '', recommended = false } = {},
) {
  const title = query.trim().toLocaleLowerCase('tr');
  return exercises.filter(exercise => exercise.title.toLocaleLowerCase('tr').includes(title) &&
    (!category || exercise.category === category) && (!level || exercise.level === level) &&
    (!duration || String(exercise.duration) === duration) && (!recommended || exercise.recommended));
}
export const workshopRevealOptions = {
  start: 'Yazma başladığında', manual: 'Yönetici açıkladığında', scheduled: 'Belirli tarih ve saat',
  '5': 'Başlangıçtan 5 dakika önce', '10': 'Başlangıçtan 10 dakika önce', '15': 'Başlangıçtan 15 dakika önce',
};
export const workshopNoticeAudiences = {
  applicants: 'Tüm başvuranlar', assigned: 'Oturuma atananlar', confirmed: 'Kesin katılımcılar',
  reconsider: 'Yeniden onay bekleyenler', waitlisted: 'Yedekler',
};

export const meetupBetaSummary = ({ target, completed, planned, remaining }: MeetupBetaProgress) =>
  `Beta hedefi ${target} · ${completed} tamamlanan · ${planned} planlanan · ${remaining} kalan hak`;

export const meetupBetaPending = 'Tüm beta hakları planlanmış buluşmalara ayrıldı. Beta durumu kesinleşene kadar duyuru bekler.';
