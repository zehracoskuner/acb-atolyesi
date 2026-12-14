import { describe, expect, it } from 'vitest';
import { canEditEvent, canTransition, defaultTimeZone } from '../config/liveWritingEvents.js';
import { readCatalog, snapshotExercise } from '../services/liveWritingCatalog.js';
import { parseEventSchedule, requireFutureSchedule } from '../services/liveWritingSchedule.js';
import { filterLiveExercises } from '../../shared/liveWritingAdmin.ts';
import { randomExercise } from '../../shared/writingExercises.ts';
import { achievementDisplay } from '../config/liveWritingAchievements.js';
import { awardKinds } from '../services/liveWritingAchievementRecords.js';
import { discoveryShadowContribution, discoveryShadowPolicy } from '../services/liveWritingDiscovery.js';

describe('live writing catalog', () => {
  it('uses all shared IDs, eight categories and complete, independently selectable exercise snapshots', () => {
    const catalog = readCatalog();
    expect(new Set(catalog.items.map(item => item.id)).size).toBe(100);
    expect(Object.keys(catalog.categories)).toHaveLength(8);
    const now = new Date();
    for (const item of catalog.items) {
      const snapshot = snapshotExercise(item.id, now);
      expect(snapshot).toMatchObject({ id: item.id, title: item.title, category: item.category, level: item.level,
        duration: item.duration, prompt: expect.any(String), constraints: expect.any(String), gain: expect.any(String),
        hint: expect.any(String), capturedAt: now, contentHash: expect.stringMatching(/^[a-f\d]{64}$/) });
      expect(snapshot.examples).toHaveLength(3);
    }
  });

  it('combines all filters and excludes the rejected item when drawing another candidate', () => {
    const catalog = readCatalog();
    const recommended = filterLiveExercises(catalog.items, { recommended: true });
    expect(recommended.map(item => item.id)).toEqual(expect.arrayContaining([
      'another-possibility', 'object-memory', 'color-over-time', 'perspective-object', 'dialogue',
      'self-deception', 'visible-seal', 'word-bank-change', 'thought-in-motion', 'shape-of-a-feeling',
    ]));
    expect(recommended).toHaveLength(10);
    expect(filterLiveExercises(catalog.items, { query: 'NESNELERİN', category: 'description', level: 'starter', duration: '5', recommended: true })
      .map(item => item.id)).toEqual(['object-memory']);
    const first = randomExercise(recommended, '', () => 0);
    expect(randomExercise(recommended, first.id, () => 0).id).not.toBe(first.id);
    expect(randomExercise([first], first.id)).toBeUndefined();
  });
});

describe('live writing schedule and phase rules', () => {
  const input = { startsAt: '2030-11-05T20:00', registrationOpensAt: '2030-11-04T10:30', registrationClosesAt: '2030-11-05T19:30' };
  const parse = overrides => parseEventSchedule({ ...input, ...overrides }, defaultTimeZone);

  it('converts Istanbul times to UTC and accepts an already stored schedule during edits', () => {
    const schedule = parse();
    expect(schedule.timeZone).toBe('Europe/Istanbul');
    expect(schedule.startsAt.toISOString()).toBe('2030-11-05T17:00:00.000Z');
    const now = new Date('2030-11-05T10:00Z');
    expect(() => requireFutureSchedule(schedule, now)).toThrow('gelecekte');
    expect(() => requireFutureSchedule(schedule, now, schedule)).not.toThrow();
  });

  it.each([
    { startsAt: '2030-02-30T20:00' }, { startsAt: '2030-11-05T24:00' }, { startsAt: '2030-11-05T20:00Z' },
    { registrationClosesAt: '2030-11-05T20:01' }, { registrationOpensAt: input.registrationClosesAt },
    { timeZone: '+02:00' }, { timeZone: 'Mars/Olympus' },
    { timeZone: 'Europe/Berlin', registrationOpensAt: '2030-03-31T02:30' },
    { timeZone: 'Europe/Berlin', registrationOpensAt: '2030-10-27T02:30' },
  ])('rejects invalid, reversed and ambiguous wall times %j', overrides => {
    expect(() => parse(overrides)).toThrow(expect.objectContaining({ status: 400 }));
  });

  it('reserves legal transitions and prevents edits after the first writing start', () => {
    const from = (status, next, adminApprovesResults = true) => canTransition({ status, settings: { adminApprovesResults } }, next);
    expect(from('draft', 'results_published')).toBe(false);
    expect(from('writing', 'reviewing')).toBe(false);
    expect(from('writing', 'writing')).toBe(false);
    expect(from('cancelled', 'gathering')).toBe(false);
    expect(from('results_published', 'results_review')).toBe(false);
    expect(from('writing_paused', 'writing')).toBe(true);
    expect(from('submission', 'reviewing')).toBe(true);
    expect(from('review_complete', 'results_published')).toBe(false);
    expect(from('review_complete', 'results_published', false)).toBe(false);
    expect(canTransition({ status: 'review_complete' }, 'results_published', { adminPublish: true })).toBe(true);
    expect(canEditEvent({ status: 'gathering' })).toBe(true);
    expect(canEditEvent({ status: 'postponed', writingStartedAt: new Date() })).toBe(false);
  });
});

describe('workshop achievements', () => {
  it('uses numbered cup titles, explicit group placement and descriptive criterion titles', () => {
    const event = { name: 'Birlikte Yazıyoruz', eventNumber: 1, reviewGroupCount: 1 };
    expect(['rank_1', 'rank_2', 'rank_3'].map(kind => achievementDisplay(event, kind, 1))).toMatchObject([
      { trophy: 'gold', trophyLabel: 'Altın kupa', title: 'Birlikte Yazıyoruz #01 Birincisi', groupLabel: null },
      { trophy: 'silver', trophyLabel: 'Gümüş kupa', title: 'Birlikte Yazıyoruz #01 İkincisi' },
      { trophy: 'bronze', trophyLabel: 'Bronz kupa', title: 'Birlikte Yazıyoruz #01 Üçüncüsü' },
    ]);
    const grouped = { ...event, eventNumber: 123, reviewGroupCount: 2 };
    expect(achievementDisplay(grouped, 'rank_1', 2).title).toBe('Birlikte Yazıyoruz #123 Grup 2 Birincisi');
    expect(['exercise_fit', 'originality', 'style', 'reader_impact'].map(kind => achievementDisplay(grouped, kind, 2))).toMatchObject([
      { title: 'Egzersize uygunluk birincisi', groupLabel: 'Grup 2' }, { title: 'Özgünlük ve yaratıcılık birincisi' },
      { title: 'Anlatım ve üslup birincisi' }, { title: 'Okur üzerindeki etki birincisi' },
    ]);
  });

  it('derives records from eligible ranked evidence only', () => {
    const row = { rank: 2, group: 2, reviewCount: 3, achievements: ['style', 'unknown'] };
    expect(awardKinds(row, 3)).toEqual(['rank_2', 'style']);
    expect(awardKinds({ ...row, rank: 4 }, 3)).toEqual(['style']);
    expect(awardKinds(row, 4)).toEqual([]);
    expect(awardKinds(row, null)).toEqual([]);
    expect(awardKinds({ ...row, reviewCount: 1 }, 1)).toEqual([]);
    expect(awardKinds({ ...row, rank: null }, 3)).toEqual([]);
  });

  it('gates the shadow contribution, decays it and uses the strongest award per event', () => {
    const now = Date.now();
    const day = 86_400_000;
    const policy = discoveryShadowPolicy({ LIVE_WRITING_DISCOVERY_SHADOW_ENABLED: 'true' });
    const award = { event: 'a', kind: 'rank_1', valid: true, showAward: true, earnedAt: new Date(now - 15 * day) };
    const measure = (rows, options = {}) => discoveryShadowContribution(rows, { eligible: true, policy, now, ...options });
    expect(measure([award, { ...award, kind: 'style' }])).toBe(policy.cap / 2);
    expect(measure([award, { ...award, event: 'b' }, { ...award, event: 'c' }])).toBe(policy.cap);
    expect(measure([{ ...award, showAward: false }, { ...award, valid: false }])).toBe(0);
    expect(measure([award], { now: now + 16 * day })).toBe(0);
    expect(measure([award], { eligible: false })).toBe(0);
    expect(measure([award], { policy: discoveryShadowPolicy({}) })).toBe(0);
  });
});
