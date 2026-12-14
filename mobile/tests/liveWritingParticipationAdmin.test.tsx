import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { liveParticipationBody, liveParticipationForm } from '../../shared/liveWritingAdmin';
import type { LiveCatalog, LiveEvent } from '../src/components/AdminLiveWritingForms';
import {
  MobileParticipantList, MobileParticipationControls, MobileParticipationOverview,
} from '../src/components/AdminLiveWritingParticipation';

const mocks = vi.hoisted(() => ({ resource: vi.fn(), api: vi.fn() }));
vi.mock('react-native', () => ({
  View: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
  Text: ({ children }: React.PropsWithChildren) => <span>{children}</span>,
}));
vi.mock('../src/ui', () => ({
  useUI: () => ({ styles: {} }), ErrorBox: () => null, Field: () => null, SearchField: () => null,
  Button: ({ title, disabled }: { title: string; disabled?: boolean }) => <button disabled={disabled}>{title}</button>,
  Chip: ({ title }: { title: string }) => <button>{title}</button>,
  SectionHeading: ({ title, detail }: { title: string; detail?: string }) => <header><h2>{title}</h2>{detail}</header>,
}));
vi.mock('../src/components/AdminShared', () => ({
  AdminLoadState: () => null, AdminPager: () => null, AdminRefresh: () => null, useAdminAction: () => ({}),
  AdminEntry: ({ title, detail, children }: React.PropsWithChildren<{ title: string; detail?: string }>) =>
    <article><h3>{title}</h3><p>{detail}</p>{children}</article>,
}));
vi.mock('../src/useResource', () => ({ useResource: mocks.resource }));
vi.mock('../src/api', () => ({ api: mocks.api }));
vi.mock('../src/components/AdminLiveWritingForms', () => ({ mobileLiveEventsPath: '/admin/live-writing-events' }));

const startsAt = '2026-12-12T18:00:00.000Z';
const opensAt = '2026-12-11T18:00:00.000Z';
const closesAt = '2026-12-12T16:00:00.000Z';
const confirmation = { opensAt, closesAt, offerMinutes: 30, priorityMinutes: 60 };
const event: LiveEvent = {
  _id: 'event-fixture', name: 'Birlikte Yazıyoruz', startsAt, timeZone: 'Europe/Istanbul', shortDescription: 'Deneme atölyesi',
  registrationOpensAt: opensAt, registrationClosesAt: closesAt, description: '', type: 'scored', status: 'approved',
  settings: { totalCapacity: 50 }, exercise: { id: 'fixture', title: 'Özel egzersiz', category: 'creative', level: 'starter',
    duration: 15, prompt: 'Gizli yönlendirme', constraints: '', hint: '', gain: '', examples: ['Bir', 'İki', 'Üç'] },
  revision: 3, canEdit: true, canDelete: false, actions: ['postpone', 'cancel'], history: [], canManageParticipation: true,
  confirmation, announcedAt: opensAt, reviewEnabled: false,
  stats: { totalApplications: 75, activeApplications: 75, committed: 50, capacity: 50, reserved: 30, offered: 0,
    confirmed: 20, waitlisted: 25, withdrawn: 0, expired: 0, attendance: 0, notCheckedIn: null, noShow: null,
    estimatedGroups: [13, 13, 12, 12], recommendedMinimum: 6, belowRecommendedMinimum: false },
  preview: { id: 'event-fixture', eventNumber: 1, name: 'Birlikte Yazıyoruz', startsAt, timeZone: 'Europe/Istanbul',
    shortDescription: 'Deneme atölyesi', description: '', type: 'scored', status: 'approved', category: null, level: null,
    pinned: true, scheduleVersion: 1, estimatedMinutes: 42, writingMinutes: 15, reviewMinutes: 20,
    activeApplications: 75, totalApplications: 75, capacity: 50, committed: 50, confirmed: 20, waitlisted: 25, approved: true,
    registration: { open: true, opensAt, closesAt, closedAt: null, full: true, priorityUntil: null, placement: 'first_come' },
    confirmation: { open: true, opensAt, closesAt, offerMinutes: 30, offersEndBy: startsAt },
    room: { open: false, opensAt: startsAt, closesAt: startsAt },
  },
};
const catalog: LiveCatalog = {
  eventTypes: { scored: 'Puanlamalı canlı yazı etkinliği' }, categories: {}, levels: {}, items: [], durations: [],
  eventStatusLabels: {}, eventBuckets: {}, numberSettings: {}, booleanSettings: {}, defaultTimeZone: 'Europe/Istanbul',
  scoring: { version: 1, criteria: [], minScore: 1, maxScore: 5, minTotal: 4, maxTotal: 20 },
  initialTotalCapacity: 150, recommendedAttendance: 6,
};

describe('Expo Canlı Yazı Atölyesi yönetimi', () => {
  it('kullanıcı özelliği kapalıyken gerçek sayaçları ve etkileşimsiz duyuru önizlemesini gösterir', () => {
    const html = renderToStaticMarkup(<MobileParticipationOverview item={event} catalog={catalog}/>);
    expect(html).toContain('Toplam başvuru · 75');
    expect(html).toContain('Kesin katılım · 20');
    expect(html).toContain('Yedek liste · 25');
    expect(html).toContain('13 + 13 + 12 + 12');
    expect(html).toContain('<button disabled="">Yedek listeye katıl</button>');
    expect(html).not.toMatch(/Gizli yönlendirme|Özel egzersiz|Henüz gelmeyenler/);
    expect(mocks.api).not.toHaveBeenCalled();
  });

  it('katılımcı listesini ortak yönetici URL’sinden sayfalı okur ve güncel teklif durumunu gösterir', () => {
    mocks.resource.mockReturnValue({ data: { total: 1, page: 1, pages: 1, items: [{
      userId: 'member-fixture', username: 'DenemeYazarı', status: 'offered', queueOrder: 51, requestedAt: opensAt,
      statusChangedAt: closesAt, offerExpiresAt: closesAt, joinCount: 2,
    }] } });
    const html = renderToStaticMarkup(<MobileParticipantList item={event}/>);
    expect(mocks.resource).toHaveBeenCalledWith('/admin/live-writing-events/event-fixture/participants?page=1&status=&search=');
    expect(html).toContain('Yer teklif edildi · Sıra 51');
    expect(html).toContain('Yeniden katıldı');
    expect(html).toContain('Son kabul');
  });

  it('mobil yönetim işlemlerini etkinlik sürümü ve yerel saatle ortak API biçimine dönüştürür', () => {
    const html = renderToStaticMarkup(<MobileParticipationControls item={event} refresh={() => {}} followUp={() => {}}
      saved={async () => {}}/>);
    expect(html).toContain('Kontenjanı değiştir');
    expect(html).toContain('Yedek listeden sırayla kabul et');
    expect(html).toContain('Yedekler için yeni taslak');
    const form = liveParticipationForm(event);
    expect(liveParticipationBody('capacity', event.revision, 'İzole test', { ...form, capacity: '51' }))
      .toEqual({ action: 'capacity', revision: 3, reason: 'İzole test', capacity: 51 });
    expect(liveParticipationBody('confirmation', event.revision, 'İzole test', form)).toMatchObject({
      confirmation: { opensAt: '2026-12-11T21:00', closesAt: '2026-12-12T19:00', offerMinutes: 30 },
    });
  });
});
