import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { afterAll, beforeAll, expect, it } from 'vitest';
import Event from '../models/LiveWritingEvent.js';
import Notification from '../models/Notification.js';
import { workshopListDeadline } from '../services/liveWritingSchedule.js';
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
  await request(`${path}/lobby?room=1`, other);
  expect((await request(`${manage}/live`, admin)).data.stats.inWaitingRoom).toBe(1);
  const announcement = { requestId:randomUUID(), message:'Bekleme odasına özel.' };
  expect((await request(`${manage}/lobby-announcement`, member, 'POST', announcement)).status).toBe(403);
  expect((await request(`${manage}/lobby-announcement`, admin, 'POST', announcement)).data).toMatchObject({ count:1 });
  expect((await request(`${path}/lobby`, other)).data.lobbyAnnouncement?.message).toBe(announcement.message);
  expect(JSON.stringify((await request(`${eventPath}/pinned`, member)).data)).not.toContain(announcement.message);
  await clock(startsAt - minute);
  expect((await join(member, 2)).status).toBe(409);
  await clock(startsAt);
  expect((await request(`${path}/lobby?room=1`, other)).data).toMatchObject({ status: 'writing', exercise: { title: waiting.data.exerciseTitle } });
  expect((await request(`${path}/room`, other)).status).toBe(200);

  const reviewingAt = startsAt + 23 * minute;
  await clock(reviewingAt);
  await request(`${path}/lobby`, other);
  await clock(+workshopListDeadline(await Event.findById(item._id).lean()));
  for (const account of [admin, other]) account.token = (await server.send('reauthenticate', { user: account.id })).token;
  expect((await request(`${path}/lobby`, other)).data.status).toBe('reviewing');
  expect((await request(`${adminPath}?bucket=completed`, admin)).data.items).toEqual(expect.arrayContaining([
    expect.objectContaining({ _id:item._id, status:'reviewing' }),
  ]));
  expect((await request(`${adminPath}?bucket=active`, admin)).data.items).toEqual([]);
  await clock(reviewingAt + 25 * 60 * minute);
  for (const account of [admin, other]) {
    account.token = (await server.send('reauthenticate', { user: account.id })).token;
  }
  const complete = await request(`${path}/lobby`, other);
  expect(complete.data, JSON.stringify(complete.data)).toMatchObject({ status: 'completed', participation:{ canWithdraw:false } });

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

it('keeps cancellations private, rejects withdrawal and closes a session nobody opened', async () => {
  const base = Math.ceil(Date.now() / minute) * minute;
  const startsAt = base + 10 * minute;
  const request = (...args) => workshopRequest(server, ...args);
  await server.send('clock', { at:base });
  for (const account of [admin, member, other]) account.token = (await server.send('reauthenticate', { user:account.id })).token;
  const created = await request(adminPath, admin, 'POST', { requestId:randomUUID(), organizationKind:'meetup', automaticFlow:true,
    type:'unscored', timeZone:'UTC', startsAt:new Date(startsAt).toISOString().slice(0,16) });
  expect(created.status, JSON.stringify(created.data)).toBe(201);
  const item = created.data.item;
  const path = `${eventPath}/${item._id}`;
  const manage = `${adminPath}/${item._id}`;
  expect((await request(`${manage}/status`, admin, 'PATCH', { action:'announce', revision:item.revision })).status).toBe(200);
  expect((await request(`${path}/participation/join`, member, 'POST', { requestId:randomUUID(), scheduleVersion:1,
    constructiveNoticeVersion:item.constructiveNoticeVersion })).status).toBe(200);
  await Event.updateOne({ _id:item._id }, { $set:{ technicalNotice:{ feed:true, message:'Eski özel not', at:new Date(base) } } });
  await server.send('clock', { at:startsAt });
  expect((await request(`${path}/lobby`, member)).data.status).toBe('writing');
  await server.send('clock', { at:startsAt + 37 * minute });
  expect((await request(`${path}/lobby`, member)).data.status).toBe('reviewing');
  const cutoff = +workshopListDeadline(await Event.findById(item._id).lean());
  await server.send('clock', { at:cutoff - 1 });
  for (const account of [admin, member, other]) account.token = (await server.send('reauthenticate', { user:account.id })).token;
  expect((await request(`${path}/lobby`, member)).data.status).toBe('reviewing');
  await server.send('clock', { at:cutoff });
  expect((await request(`${path}/lobby`, member)).data).toMatchObject({ status:'cancelled', participation:{ canWithdraw:false }, exercise:null });
  expect((await request(`${path}/participation/withdraw`, member, 'POST', { requestId:randomUUID(), scheduleVersion:1 })).status).toBe(409);
  expect((await request(path, other)).status).toBe(404);
  for (const account of [member, other, undefined]) {
    const feed = await request(`${eventPath}/pinned?announcements=1`, account);
    expect(feed.status).toBe(200);
    expect(feed.data).toMatchObject({ item:null, incident:null, recentParticipationId:null });
    expect(feed.data.announcements ?? []).toEqual([]);
    expect(JSON.stringify(feed.data)).not.toContain('Eski özel not');
  }
  expect((await request(`${adminPath}?bucket=cancelled`, admin)).data.items).toEqual(expect.arrayContaining([expect.objectContaining({ _id:item._id, status:'cancelled' })]));
});

it('hides an assigned cancelled slot from the feed while leaving the active series open to other readers', async () => {
  const base = Math.ceil(Date.now() / minute) * minute;
  const request = (...args) => workshopRequest(server, ...args);
  await server.send('clock', { at:base });
  for (const account of [admin, member, other]) account.token = (await server.send('reauthenticate', { user:account.id })).token;
  const startsAt = new Date(base + 10 * minute).toISOString().slice(0,16);
  const created = await request(adminPath, admin, 'POST', { requestId:randomUUID(), organizationKind:'meetup', automaticFlow:true,
    type:'unscored', timeZone:'UTC', startsAt });
  expect(created.status).toBe(201);
  const root = created.data.item;
  const manage = `${adminPath}/${root._id}`;
  expect((await request(`${manage}/status`, admin, 'PATCH', { action:'announce', revision:root.revision })).status).toBe(200);
  expect((await request(`${eventPath}/${root._id}/participation/join`, member, 'POST', { requestId:randomUUID(), scheduleVersion:1,
    constructiveNoticeVersion:root.constructiveNoticeVersion })).status).toBe(200);
  const extra = await request(`${manage}/sessions`, admin, 'POST', { requestId:randomUUID(), startsAt:new Date(base + 120 * minute).toISOString() });
  expect(extra.status).toBe(201);
  const slot = extra.data.id;
  expect((await request(`${manage}/sessions/transfer`, admin, 'POST', { user:member.id, from:root._id, target:slot })).status).toBe(200);
  const pinned = `${eventPath}/pinned?announcements=1`;
  expect((await request(pinned, member)).data.item).toMatchObject({ id:root._id, assignedSession:{ id:slot, status:'approved' } });

  const current = await request(`${adminPath}/${slot}`, admin);
  const cancelled = await request(`${adminPath}/${slot}/status`, admin, 'PATCH', { action:'cancel', revision:current.data.item.revision });
  expect(cancelled.status).toBe(200);
  expect((await request(pinned, member)).data).toMatchObject({ item:null, recentParticipationId:null, announcements:[] });
  expect((await request(eventPath, member)).data.items).toEqual([]);
  expect((await request(pinned, other)).data.item).toMatchObject({ id:root._id, participation:null, sessions:[{ id:root._id }] });
  expect((await request(pinned)).data.item).toMatchObject({ id:root._id, participation:null, sessions:[{ id:root._id }] });
  expect((await request(`${eventPath}/${slot}/lobby`, member)).data.status).toBe('cancelled');
  expect((await request(`${eventPath}/${slot}/lobby`, other)).status).toBe(404);
  const recipients = await Notification.distinct('recipient', { liveWritingEvent:slot, liveWritingNoticeKind:'cancelled' });
  expect(recipients.map(String)).toEqual([member.id]);
});
