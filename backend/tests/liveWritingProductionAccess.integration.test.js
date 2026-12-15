import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { adminPath, eventPath, isolatedWorkshop, minute, workshopRequest } from './fixtures/liveWritingAcceptanceHarness.mjs';
import Event from '../models/LiveWritingEvent.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';

let cluster, server, admin, member;

beforeAll(async () => {
  cluster = await isolatedWorkshop();
  server = await cluster.spawn({ managed: true });
  [admin, member] = await cluster.accounts(2, ['admin']);
}, 35000);

afterAll(async () => { await cluster?.close(); }, 30000);

it('enables both organizations with the production flag, hides drafts, and performs no schema writes', async () => {
  const request = (...args) => workshopRequest(server, ...args);
  const start = Math.ceil(Date.now() / minute) * minute;
  const time = offset => new Date(start + offset * minute).toISOString().slice(0, 16);
  await server.send('clock', { at: start });
  expect((await request(adminPath, member)).status).toBe(403);
  const catalog = await request(`${adminPath}/catalog`, admin);
  expect(catalog.data).toMatchObject({ adminAccessEnabled:true, memberAccessEnabled: true, tournament: expect.any(Object) });
  const appearance = '/api/live-writing-events/result-appearance';
  expect((await request(appearance, member, 'PATCH', { themeId: 'boslukta-harabeler' })).data)
    .toMatchObject({ themeId: 'boslukta-harabeler' });
  expect((await request(appearance, member)).data).toMatchObject({ themeId: 'boslukta-harabeler' });
  const ids = [];
  for (const organizationKind of ['meetup', 'contest']) {
    const body = {
      organizationKind, type: organizationKind === 'contest' ? 'scored' : 'unscored', requestId: randomUUID(),
      shortDescription: 'Sentetik yayın erişim testi.', timeZone: 'UTC', exerciseId: catalog.data.items[0].id,
      startsAt: time(35), registrationOpensAt: time(1), registrationClosesAt: time(10),
      confirmation: { opensAt: time(11), closesAt: time(33) },
    };
    const created = await request(adminPath, admin, 'POST', body);
    expect(created.status, JSON.stringify(created.data)).toBe(201);
    expect(created.data.item).toMatchObject(organizationKind === 'meetup' ? { pilotReview: true } : { contestPolicy: true });
    const { _id, revision } = created.data.item;
    expect((await request(`${eventPath}/${_id}`, member)).status).toBe(404);
    expect((await request(`${eventPath}/${_id}/showcase`)).status).toBe(404);
    expect((await request(`${eventPath}/pinned?announcements=1`, member)).data.announcements.map(item => item.id)).not.toContain(_id);
    const published = await request(`${adminPath}/${_id}/status`, admin, 'PATCH', {
      action: 'announce', revision, reason: 'Sentetik yayın erişim testi.',
    });
    expect(published.status, JSON.stringify(published.data)).toBe(200);
    expect((await request(`${eventPath}/${_id}`, member)).status).toBe(200);
    ids.push(_id);
  }
  expect((await request(`${eventPath}/pinned?announcements=1`, member)).data.announcements.map(item => item.id))
    .toEqual(expect.arrayContaining(ids));
  const management = `${adminPath}/${ids[0]}`;
  const announcement = `${eventPath}/${ids[0]}`;
  await server.send('clock', { at:start + 2 * minute });
  const { data:{ item } } = await request(announcement, member);
  const joined = await request(`${announcement}/participation/join`, member, 'POST', {
    requestId:randomUUID(), scheduleVersion:1, constructiveNoticeVersion:item.constructiveNoticeVersion,
  });
  expect(joined.status, JSON.stringify(joined.data)).toBe(200);
  await Event.updateOne({ _id:ids[0] }, { $set:{ status:'approval_pending', approvedAt:null }, $unset:{ automaticFlow:1 } });
  await Participant.updateOne({ event:ids[0], user:member.id }, { $set:{ status:'reserved' } });
  expect((await request(`${announcement}/lobby`, member)).data).toMatchObject({
    status:'approved', automaticFlow:true, participation:{ status:'confirmed', canConfirm:false },
  });
  expect((await request(`${management}/deletion-backup`, member)).status).toBe(403);
  expect((await request(`${management}/purge`, member, 'POST', {})).status).toBe(403);
  await server.send('workshop-enabled', { enabled: false });
  expect((await request(`${adminPath}/catalog`, admin)).data).toMatchObject({ adminAccessEnabled:false, memberAccessEnabled:false });
  expect((await request(`${eventPath}/pinned`, member)).status).toBe(404);
  expect((await request(adminPath, admin)).status).toBe(404);
  expect((await request(`${management}/deletion-backup`, admin)).status).toBe(404);
  expect((await request('/api/feedback', member, 'POST', { kind: 'suggestion', workshopEvent: ids[0], message: 'Kapalı.' })).status).toBe(404);
  expect((await server.send('schema-commands')).schemaCommands).toEqual([]);
}, 20000);
