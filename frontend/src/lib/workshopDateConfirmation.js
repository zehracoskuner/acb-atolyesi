import { liveEventDate, liveScheduleFields, localEventTime } from '../../../shared/liveWritingAdmin';

export function confirmWorkshopDates(current, next, { labels = liveScheduleFields, effect } = {}) {
  const timeZoneChanged = next.timeZone !== undefined && current.timeZone !== next.timeZone;
  const changes = [];

  for (const [key, label] of Object.entries(labels)) {
    if (!timeZoneChanged && localEventTime(current[key], current.timeZone) === next[key]) continue;
    const before = liveEventDate(current[key], current.timeZone);
    const after = next[key] ? liveEventDate(`${next[key]}Z`, 'UTC') : 'Otomatik belirlenecek';
    changes.push(`${label}\n${before} → ${after}`);
  }

  if (timeZoneChanged) changes.push(`Saat dilimi\n${current.timeZone} → ${next.timeZone}`);
  if (!changes.length) return true;

  return window.confirm([
    'Tarihleri değiştirmek istediğine emin misin?',
    ...changes,
    ...(effect ? [effect] : []),
  ].join('\n\n'));
}
