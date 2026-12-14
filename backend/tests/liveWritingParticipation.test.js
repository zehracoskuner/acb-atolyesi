import { describe, expect, it } from 'vitest';
import { balancedLiveWritingGroups, liveWritingNotificationKey, liveWritingParticipationApi } from '../../shared/liveWritingEvents.js';
import { confirmationSchedule, parseEventSchedule } from '../services/liveWritingSchedule.js';

describe('Canlı Yazı Atölyesi ortak sözleşmesi', () => {
  it.each([
    [1, [1]], [2, [2]], [5, [5]], [6, [6]], [15, [15]], [16, [8, 8]], [23, [12, 11]], [30, [15, 15]],
    [31, [11, 10, 10]], [60, [15, 15, 15, 15]], [100, [15, 15, 14, 14, 14, 14, 14]], [150, Array(10).fill(15)],
  ])('%s geçici katılımcı için dengeli grupları hesaplar', (count, expected) => {
    const groups = balancedLiveWritingGroups(count);
    expect(groups).toEqual(expected);
    expect(groups.reduce((sum, size) => sum + size, 0)).toBe(count);
    expect(Math.max(...groups)).toBeLessThanOrEqual(15);
    expect(Math.max(...groups) - Math.min(...groups)).toBeLessThanOrEqual(1);
  });

  it('standart ve kısa doğrulamayı yapılandırır, belirsiz yerel tarihi reddeder', () => {
    const event = { startsAt: new Date('2030-12-13T18:00:00Z'), timeZone: 'Europe/Istanbul', settings: {} };
    expect(confirmationSchedule(event, undefined, new Date('2030-12-11T18:00:00Z'))).toMatchObject({
      opensAt: new Date('2030-12-12T18:00:00Z'), closesAt: new Date('2030-12-13T16:00:00Z'), offerMinutes: 30,
    });
    const now = new Date('2030-12-13T17:40:00Z');
    const custom = confirmationSchedule(event, { opensAt: '2030-12-13T20:42', closesAt: '2030-12-13T20:49', offerMinutes: 2 }, now);
    expect(custom).toMatchObject({ opensAt: new Date('2030-12-13T17:42:00Z'), closesAt: new Date('2030-12-13T17:49:00Z'), offerMinutes: 2 });
    expect(+confirmationSchedule(event, undefined, now).closesAt).toBeLessThan(+event.startsAt);
    expect(() => confirmationSchedule(event, { closesAt: '2030-12-13T21:05' }, now)).toThrow();
    expect(() => parseEventSchedule({ timeZone: 'America/New_York', startsAt: '2030-11-03T01:30' })).toThrow();
  });

  it('iki istemciye ortak uçları ve yinelemeye dayanıklı bildirim anahtarlarını verir', async () => {
    const api = liveWritingParticipationApi(async (...args) => args);
    const body = { requestId: 'key', scheduleVersion: 1, offerVersion: 2 };
    expect(await api.command('fixture', 'confirm', body)).toEqual(['/live-writing-events/fixture/participation/confirm', 'POST', body]);
    const key = { eventId: 'event-1', scheduleVersion: 2, type: 'seat_offered', subject: 'participant-1', occurrence: '2' };
    expect(liveWritingNotificationKey(key)).toBe(liveWritingNotificationKey({ ...key }));
    expect(liveWritingNotificationKey(key)).not.toBe(liveWritingNotificationKey({ ...key, scheduleVersion: 3 }));
  });
});
