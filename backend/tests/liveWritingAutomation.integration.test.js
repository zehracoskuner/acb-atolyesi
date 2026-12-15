import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { afterAll, beforeAll, expect, it } from 'vitest';
import Event from '../models/LiveWritingEvent.js';
import { adminPath, eventPath, isolatedWorkshop, minute, workshopRequest } from './fixtures/liveWritingAcceptanceHarness.mjs';

let cluster, server, admin, member, other;

beforeAll(async () => {
  cluster = await isolatedWorkshop();
  server = await cluster.spawn({ pilot: true });
  [admin, member, other] = await cluster.accounts(3, ['admin']);
}, 35000);

afterAll(async () => { await cluster?.close(); }, 30000);

it('selects an exercise, seats applicants once, starts on time and deletes only after a complete backup', async () => {
  const base = Math.ceil(Date.now() / minute) * minute;
  const originalStart = base + 9 * minute;
  const startsAt = originalStart + 2 * minute;
  const request = (...args) => workshopRequest(server, ...args);
  const clock = at => server.send('clock', { at });
  await clock(base);
  const created = await request(adminPath, admin, 'POST', {
    requestId: randomUUID(), organizationKind: 'meetup', automaticFlow: true,
    type: 'unscored', timeZone: 'UTC', startsAt: new Date(originalStart).toISOString().slice(0, 16), settings: { totalCapacity: 1 },
  });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  const item = created.data.item;
  expect(item).toMatchObject({ automaticFlow: true, exercise: { title: expect.any(String) } });
  const path = `${eventPath}/${item._id}`;
  const manage = `${adminPath}/${item._id}`;
  const published = await request(`${manage}/status`, admin, 'PATCH', { action: 'announce', revision: item.revision });
  expect(published.status, JSON.stringify(published.data)).toBe(200);
  expect(published.data.item).toMatchObject({ status: 'approved', registrationClosesAt: new Date(originalStart - minute).toISOString() });
  expect(published.data.item.actions).not.toContain('approve');

  const join = (account, scheduleVersion = 1) => request(`${path}/participation/join`, account, 'POST', {
    requestId: randomUUID(), scheduleVersion, constructiveNoticeVersion: item.constructiveNoticeVersion,
  });
  expect((await join(member)).data.participation).toMatchObject({ status: 'confirmed', canConfirm: false });
  expect((await join(other)).data.participation.status).toBe('waitlisted');
  expect((await request(`${path}/participation/withdraw`, member, 'POST', { requestId: randomUUID(), scheduleVersion: 1 })).status).toBe(200);
  expect((await request(`${path}/lobby`, other)).data).toMatchObject({ participation: { status: 'confirmed' } });

  const latest = await request(manage, admin);
  const moved = await request(`${manage}/status`, admin, 'PATCH', { action: 'postpone', revision: latest.data.item.revision,
    timeZone: 'UTC', startsAt: new Date(startsAt).toISOString().slice(0, 16) });
  expect(moved.status, JSON.stringify(moved.data)).toBe(200);
  expect(moved.data.item).toMatchObject({ status: 'approved', registrationClosesAt: new Date(startsAt - minute).toISOString() });
  expect((await request(`${path}/lobby`, other)).data).toMatchObject({ scheduleVersion: 2, participation: { status: 'confirmed' } });

  await Event.updateOne({ _id: item._id }, { $unset: { exercise: 1 } });
  await clock(startsAt - 5 * minute);
  const waiting = await request(`${path}/lobby`, other);
  expect(waiting.data).toMatchObject({ status: 'gathering', exerciseTitle: expect.any(String), exercise: null });
  expect((await request(`${path}/participation/check-in`, other, 'POST', { requestId: randomUUID(), scheduleVersion: 2 })).status).toBe(200);
  await clock(startsAt - minute);
  expect((await join(member, 2)).status).toBe(409);
  await clock(startsAt);
  expect((await request(`${path}/lobby?room=1`, other)).data).toMatchObject({ status: 'writing', exercise: { title: waiting.data.exerciseTitle } });

  const reviewingAt = startsAt + 23 * minute;
  await clock(reviewingAt);
  await request(`${path}/lobby`, other);
  await clock(reviewingAt + 25 * 60 * minute);
  for (const account of [admin, other]) {
    account.token = (await server.send('reauthenticate', { user: account.id })).token;
  }
  const complete = await request(`${path}/lobby`, other);
  expect(complete.data, JSON.stringify(complete.data)).toMatchObject({ status: 'completed' });

  expect((await request(`${manage}/purge`, admin, 'POST', {})).status).toBe(400);
  const download = () => fetch(`${server.base}${manage}/deletion-backup`, { headers: { Authorization: `Bearer ${admin.token}` } });
  const backup = await download();
  expect(backup.status, backup.status === 200 ? undefined : await backup.text()).toBe(200);
  const receipt = backup.headers.get('X-Workshop-Backup');
  expect(receipt).toBeTruthy();
  const zip = await JSZip.loadAsync(await backup.arrayBuffer());
  expect(zip.file('yedek.json')).not.toBeNull();
  expect(await zip.file('livewritingparticipants.ejsonl').async('string')).toContain(other.id);
  await Event.updateOne({ _id: item._id }, { $set: { description: 'Yedek alındıktan sonra değişti.' } });
  expect((await request(`${manage}/purge`, admin, 'POST', { receipt })).status).toBe(409);
  const freshBackup = await download();
  expect(freshBackup.status).toBe(200);
  await freshBackup.arrayBuffer();
  expect((await request(`${manage}/purge`, admin, 'POST', { receipt: freshBackup.headers.get('X-Workshop-Backup') })).status).toBe(204);
  expect((await request(manage, admin)).status).toBe(404);
});
