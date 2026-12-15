import { numberSettings } from '../config/liveWritingEvents.js';

function invalid(message) {
  throw Object.assign(new Error(message), { status: 400 });
}

function eventClock(input, defaultTimeZone) {
  const timeZone = input.timeZone ?? defaultTimeZone;
  if (typeof timeZone !== 'string' || timeZone.length > 80 || !/^(?:UTC|[A-Za-z]+(?:\/[A-Za-z0-9_+\-]+)+)$/.test(timeZone)) {
    invalid('Geçerli bir IANA saat dilimi girin.');
  }
  let clock;
  try {
    clock = new Intl.DateTimeFormat('sv-SE', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    invalid('Geçerli bir IANA saat dilimi girin.');
  }

  function parse(value, label) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) invalid(`${label} için geçerli bir tarih ve saat girin.`);
    const wallTime = Date.parse(`${value}:00Z`);
    if (!Number.isFinite(wallTime) || new Date(wallTime).toISOString().slice(0, 16) !== value) {
      invalid(`${label} için geçerli bir tarih ve saat girin.`);
    }
    // Probe both sides of a possible offset change and round-trip the local time.
    const at = ms => clock.format(ms).replace(' ', 'T');
    const offsets = new Set([-36, -24, -12, 0, 12, 24, 36].map(hours => {
      const sample = wallTime + hours * 3600000;
      return Date.parse(`${at(sample)}:00Z`) - sample;
    }));
    const matches = [...offsets].map(offset => wallTime - offset).filter(ms => at(ms) === value);
    if (matches.length !== 1) invalid(`${label} seçilen saat diliminde tek bir zamana karşılık gelmiyor.`);
    return new Date(matches[0]);
  }

  return { timeZone, parse };
}

export function parseWorkshopLocalTime(value, timeZone) {
  return eventClock({ timeZone }, timeZone).parse(value, 'Oturum başlangıcı');
}

export function parseEventSchedule(input, defaultTimeZone) {
  const { timeZone, parse } = eventClock(input, defaultTimeZone);
  const startsAt = parse(input.startsAt, 'Etkinlik başlangıcı');
  const registrationOpensAt = parse(input.registrationOpensAt, 'Katılım başlangıcı');
  const registrationClosesAt = parse(input.registrationClosesAt, 'Katılım bitişi');
  if (registrationOpensAt >= registrationClosesAt || registrationClosesAt > startsAt) {
    invalid('Katılım başlangıcı katılım bitişinden önce, katılım bitişi de en geç etkinlik başlangıcında olmalı.');
  }
  return { timeZone, startsAt, registrationOpensAt, registrationClosesAt };
}

export function automaticEventSchedule(input, defaultTimeZone, previous) {
  const { timeZone, parse } = eventClock(input, defaultTimeZone);
  const startsAt = parse(input.startsAt, 'Etkinlik başlangıcı');
  if (+startsAt === +previous?.startsAt && timeZone === previous.timeZone) {
    return { timeZone, startsAt, registrationOpensAt: previous.registrationOpensAt, registrationClosesAt: previous.registrationClosesAt };
  }
  return { timeZone, startsAt, registrationOpensAt: new Date(+startsAt - 7 * 86400_000),
    registrationClosesAt: new Date(+startsAt - 60_000) };
}

export function requireFutureSchedule(schedule, now, previous) {
  for (const key of ['startsAt', 'registrationOpensAt', 'registrationClosesAt']) {
    if (schedule[key] <= now && (previous?.timeZone !== schedule.timeZone || +previous?.[key] !== +schedule[key])) {
      invalid('Yeni etkinlik ve katılım saatleri gelecekte olmalı.');
    }
  }
}

const minute = 60_000;
export const gatheringOpensAt = event => new Date(+event.startsAt - (event.settings.gatheringMinutes ?? 5) * minute);
export const workshopLobbyPresenceSince = at => new Date(+at - 40_000);

const liveDurationDefaults = ['writingMinutes', 'submissionGraceMinutes', 'reviewMinutes']
  .map(key => [key, numberSettings[key].default]);
const workshopCleanupDelay = 4 * 60 * minute;

export function workshopListDeadline(event) {
  const plannedEnd = +event.startsAt + liveDurationDefaults
    .reduce((total, [key, fallback]) => total + (event.settings?.[key] ?? fallback) * minute, 0);
  return new Date(Math.max(plannedEnd, +event.submissionEndsAt || 0, +event.reviewLiveEndsAt || 0) + workshopCleanupDelay);
}

export function workshopListDeadlineReached(at) {
  const minutes = liveDurationDefaults.map(([key, fallback]) => ({ $ifNull: [`$settings.${key}`, fallback] }));
  const plannedEnd = { $add: ['$startsAt', { $multiply: [{ $add: minutes }, minute] }] };
  const lastLiveEnd = { $max: [plannedEnd, '$submissionEndsAt', '$reviewLiveEndsAt'] };
  return { $expr: { $lte: [{ $add: [lastLiveEnd, workshopCleanupDelay] }, at] } };
}
export const gatheringClosesAt = event => new Date(+event.startsAt + (event.settings.lateJoinMinutes ?? 2) * minute);

export function confirmationSchedule(event, input, now) {
  if (input !== undefined && (!input || typeof input !== 'object' || Array.isArray(input))) invalid('Doğrulama ayarları geçersiz.');
  const { parse } = eventClock(event, event.timeZone);
  const start = +event.startsAt;
  const gathering = +gatheringOpensAt(event);
  // Close verification before gathering when possible. For very short notice,
  // preserve a confirmation window and allow it to overlap early gathering.
  const boundary = gathering > +now + minute ? gathering : start;
  const defaultOpen = Math.max(+now, start - 24 * 60 * minute);
  const regularClose = start - 120 * minute;
  const defaultClose = regularClose > defaultOpen ? regularClose : Math.floor((defaultOpen + boundary) / 2);
  const opensAt = input?.opensAt ? parse(input.opensAt, 'Doğrulama başlangıcı') : new Date(defaultOpen);
  const closesAt = input?.closesAt ? parse(input.closesAt, 'Son onay süresi') : new Date(defaultClose);
  const offerMinutes = input?.offerMinutes ?? 30;
  const priorityMinutes = input?.priorityMinutes ?? 60;
  if (opensAt >= closesAt || +closesAt >= start || closesAt <= now ||
      !Number.isInteger(offerMinutes) || offerMinutes < 1 || offerMinutes > 1440 ||
      !Number.isInteger(priorityMinutes) || priorityMinutes < 1 || priorityMinutes > 1440) {
    invalid('Doğrulama etkinlikten önce bitmeli. Teklif ve öncelik süreleri 1–1440 dakika olmalı.');
  }
  return { opensAt, closesAt, offerMinutes, priorityMinutes };
}
