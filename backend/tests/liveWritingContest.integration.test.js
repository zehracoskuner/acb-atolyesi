import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Types } from 'mongoose';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import Achievement from '../models/LiveWritingAchievement.js';
import Notification from '../models/Notification.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result } from '../models/LiveWritingReview.js';
import { scoringV1 } from '../config/liveWritingEvents.js';
import { contestDay } from '../services/liveWritingContestPolicy.js';
import { adminPath,eventPath,isolatedWorkshop,key,minute,workshopRequest } from './fixtures/liveWritingAcceptanceHarness.mjs';

const flags = { contest:true, tournament:true };
const baseline = Math.ceil(Date.now()/minute)*minute;
const score = value => Object.fromEntries(scoringV1.criteria.map(({ id }) => [id,value]));
const iso = date => new Date(date).toISOString().slice(0,16);
const reason = 'Yalıtılmış Kalem Ustaları doğrulaması';
let cluster,left,right,admin,outsiders,writers;
const clock = at => Promise.all([left,right].map(node => node.send('clock',{ at })));
async function ok(node,path,who,method,body) {
  const result = await workshopRequest(node,path,who,method,body);
  expect(result.status,`${method ?? 'GET'} ${path} ${JSON.stringify(result.data)}`).toBeLessThan(300);
  return result.data;
}
const member = (id,path,who,method,body,node = left) => ok(node,`${eventPath}/${id}/${path}`,who,method,body);
const detail = async id => (await ok(left,`${adminPath}/${id}`,admin)).item;
const control = async (id,path,action,extra = {}) => ok(left,`${adminPath}/${id}/${path}`,admin,path === 'status' ? 'PATCH' : 'POST',
  { action,reason,revision:(await detail(id)).revision,...extra });

beforeAll(async () => {
  cluster = await isolatedWorkshop();
  [left,right] = await Promise.all([cluster.spawn(flags),cluster.spawn(flags)]);
  const users = await cluster.accounts(11,['admin']);
  admin = users[0]; outsiders = users.slice(1,3); writers = users.slice(3);
},35000);
afterAll(async () => { await cluster?.close(); },30000);

async function create(at,capacity,minimum = 7) {
  await clock(at);
  const start = at + 35*minute;
  const catalog = await ok(left,`${adminPath}/catalog`,admin);
  const { item } = await ok(left,adminPath,admin,'POST',{ organizationKind:'contest', type:'scored', requestId:randomUUID(),
    timeZone:'UTC', shortDescription:reason, startsAt:iso(start), registrationOpensAt:iso(at+minute), registrationClosesAt:iso(at+10*minute),
    confirmation:{ opensAt:iso(at+11*minute), closesAt:iso(start-2*minute) }, exerciseId:catalog.items[0].id,
    contestSettings:{ communityDays:7,minimum,ideal:30 }, settings:{ totalCapacity:capacity, maxWords:100, writingMinutes:1,
      submissionGraceMinutes:0,reviewMinutes:1,groupCapacity:2,targetReviews:1 } });
  expect(item).toMatchObject({ contestPolicy:true, contestSettings:{ communityDays:7, minimum,ideal:30 }, criterionAwardsEnabled:false });
  return { id:item._id,start };
}

async function liveFirst({ id,start }, people, skipConsent = -1) {
  await control(id,'status','announce');
  await clock(start-30*minute);
  await Promise.all(people.map((who,index) => member(id,'participation/join',who,'POST',key({ publicationNoticeVersion:2,
    constructiveNoticeVersion:1, leaderboardConsent:true, ...(index !== skipConsent && { contestCommunityVersion:1 }) }))));
  await clock(start-15*minute);
  await control(id,'status','approve',{ allowSmall:true });
  await Promise.all(people.map(who => member(id,'participation/confirm',who,'POST',key())));
  await clock(start-minute);
  await Promise.all(people.map(who => member(id,'participation/check-in',who,'POST',key())));
  await clock(start);
  await member(id,'room',people[0]);
  await Promise.all(people.map(async (who,index) => {
    const writerId = randomUUID();
    const { text } = await member(id,'writer',who,'PUT',{ writerId,revision:0 });
    await member(id,'submission',who,'PUT',{ writerId,revision:text.revision,text:`Yalıtılmış özgün metin ${index}.`,confirmed:true },index%2 ? left:right);
  }));
  await clock(start+minute+1000);
  await member(id,'room',people[0]);
  await control(id,'reviews','open');
}

it('seals qualification and community votes, preserves consent, and approves only true co-winners after day seven', async () => {
  const event = await create(baseline,8);
  const { id,start } = event;
  const unavailable = await cluster.spawn({ contest:true });
  expect((await workshopRequest(unavailable,`${eventPath}/${id}`,writers[0])).status).toBe(404);
  await liveFirst(event,writers,7);
  const texts = await Text.find({ event:id }).lean();
  expect(texts).toHaveLength(8);
  const owner = new Map(texts.map(row => [String(row._id),writers.findIndex(writer => writer.id === String(row.user))]));
  const raw = await Review.find({ event:id }).lean();
  expect(raw).toHaveLength(40);
  expect([...Map.groupBy(raw,row => String(row.submission)).values()].every(rows => rows.length === 5)).toBe(true);
  const accounts = new Map(writers.map(who => [who.id,who]));
  const first = async row => {
    const author = owner.get(String(row.submission));
    const value = author <= 1 ? 5 : author === 6 ? 2 : 3;
    return member(id,`reviews/${row.assignment}`,accounts.get(String(row.reviewer)),'PUT',{
      action:'complete', revision:row.revision, requestId:randomUUID(), scores:score(value) });
  };
  for (const row of raw.slice(1)) await first(row);
  await clock(start+2*minute+2000);
  await member(id,'reviews',writers[0]);
  const before = await ok(left,`${adminPath}/${id}/reviews`,admin);
  expect(before.tournament.categories.E).toBe(1);
  expect((await workshopRequest(left,`${adminPath}/${id}/reviews`,admin,'POST',{
    revision:before.revision,action:'contest_open_community',reason })).status).toBe(409);
  await control(id,'reviews','contest_reopen_first');
  const missing = raw[0];
  const volunteer = writers.find((who,index) => who.id !== String(missing.reviewer) && owner.get(String(missing.submission)) !== index &&
    !raw.some(row => String(row.reviewer) === who.id && String(row.submission) === String(missing.submission)));
  expect(volunteer).toBeDefined();
  const extra = await member(id,'reviews/extra',volunteer,'POST',{ requestId:randomUUID() });
  const extraRow = await Review.findOne({ event:id,assignment:extra.assignment }).lean();
  expect(String(extraRow.submission)).toBe(String(missing.submission));
  await first(extraRow);
  await clock(start+3*minute+3000);
  await member(id,'reviews',writers[0]);
  await control(id,'reviews','contest_open_community');
  const opened = await Event.findById(id).lean();
  expect(+opened.reviewEndsAt - +opened.contestCommunityAt).toBe(7*contestDay);
  expect(await Text.countDocuments({ event:id,'contestQualification.admitted':true })).toBe(6);
  expect((await ok(left,`${eventPath}/pinned`,outsiders[0])).contests[0]).toMatchObject({ id });
  expect((await workshopRequest(left,`${eventPath}/${id}/reviews`,writers[0])).status).toBe(404);
  const next = (who,node = left) => member(id,'community/assignment',who,'POST',{ noticeVersion:1 },node).then(data => data.item);
  const [a,b] = await Promise.all([next(outsiders[0],left),next(outsiders[0],right)]);
  expect(a.assignment).toBe(b.assignment);
  expect(Object.keys(a).sort()).toEqual(['assignment','criteria','endsAt','expiresAt','text']);
  for (const node of [left,right]) await member(id,`community/${a.assignment}/report`,outsiders[0],'POST',{ reason:'personal_information' },node);
  expect(await Review.findOne({ event:id,assignment:a.assignment }).lean()).toMatchObject({ reports:[{ kind:'text',reason:'personal_information' }] });
  const textIndex = value => +value.match(/\d+(?=\.$)/)[0];
  const eligibleTexts = await Text.distinct('_id',{ event:id,'contestQualification.admitted':true });
  const scanner = writers.find((who,index) => eligibleTexts.some(text => owner.get(String(text)) !== index &&
    !raw.some(row => String(row.reviewer) === who.id && String(row.submission) === String(text))));
  expect(scanner).toBeDefined();
  const assignedWriter = await next(scanner);
  expect(textIndex(assignedWriter.text)).not.toBe(writers.indexOf(scanner));
  expect(raw.filter(row => String(row.reviewer) === scanner.id).map(row => owner.get(String(row.submission))))
    .not.toContain(textIndex(assignedWriter.text));
  expect((await workshopRequest(left,`${eventPath}/${id}/community/${a.assignment}`,outsiders[1],'PUT',
    { requestId:randomUUID(),scores:score(5) })).status).toBe(404);
  for (const who of outsiders) {
    for (let index = 0; index < 6; index++) {
      const item = await next(who,index%2 ? left:right);
      expect(item).toBeTruthy();
      const request = { requestId:randomUUID(),scores:score(textIndex(item.text) <= 1 ? 5 : 1) };
      await member(id,`community/${item.assignment}`,who,'PUT',request);
      await member(id,`community/${item.assignment}`,who,'PUT',request,right);
    }
    expect(await next(who)).toBeNull();
  }
  expect(await Text.countDocuments({ event:id,'contestQualification.admitted':true })).toBe(6);
  expect(await Review.countDocuments({ event:id, community:true,status:'completed' })).toBe(12);
  const openSummary = (await ok(left,`${adminPath}/${id}/reviews`,admin)).tournament;
  expect(openSummary).toMatchObject({ sufficient:true, reachMinimum:6, reachIdeal:0, community:12 });
  expect(openSummary.standings.every(row => !row.winner)).toBe(true);
  expect(openSummary.standings.some(row => row.average < 2.5 && row.count === 7)).toBe(true);
  const target = writers[textIndex(assignedWriter.text)];
  await member(id,'community-consent',target,'DELETE');
  const assignmentPath = `${eventPath}/${id}/community/${assignedWriter.assignment}`;
  expect((await workshopRequest(left,assignmentPath,scanner)).status).toBe(404);
  expect((await workshopRequest(right,assignmentPath,scanner,'PUT',{ requestId:randomUUID(),scores:score(5) })).status).toBe(404);
  expect((await workshopRequest(left,`${adminPath}/${id}/reviews`,admin,'POST',{
    revision:(await detail(id)).revision,action:'finalize',reason })).status).toBe(409);
  await clock(+opened.reviewEndsAt+1000);
  for (const who of [admin,...writers,...outsiders]) who.token = (await left.send('reauthenticate',{ user:who.id })).token;
  await left.send('workshop-tick',{ at:+opened.reviewEndsAt+1000 });
  expect((await workshopRequest(left,`${eventPath}/${id}/community/assignment`,outsiders[0],'POST',{ noticeVersion:1 })).status).toBe(404);
  await control(id,'reviews','finalize');
  expect(await Achievement.countDocuments({ event:id })).toBe(0);
  expect(await Result.countDocuments({ event:id,rank:1,reviewCount:7,averageScore:5,scoreMax:5 })).toBe(2);
  expect((await workshopRequest(left,`${adminPath}/${id}/reviews`,admin,'POST',{
    revision:(await detail(id)).revision,action:'publish',reason })).status).toBe(409);
  const approval = { revision:(await detail(id)).revision,reason };
  const preview = await ok(left,`${adminPath}/${id}/leaderboard`,admin);
  expect(preview.items).toHaveLength(2);
  expect(preview.items.every(row => row.rank === 1 && row.publishedEntry.text)).toBe(true);
  await ok(left,`${adminPath}/${id}/achievements`,admin,'POST',approval);
  await ok(right,`${adminPath}/${id}/achievements`,admin,'POST',approval);
  expect(await Achievement.countDocuments({ event:id,kind:'rank_1',valid:true })).toBe(2);
  await control(id,'reviews','publish');
  await ok(left,`${adminPath}/${id}/leaderboard`,admin,'POST',{ revision:(await detail(id)).revision });
  await Promise.all([left,right].map(node => node.send('workshop-tick',{ at:+opened.reviewEndsAt+1000 })));
  expect(await Notification.countDocuments({ liveWritingEvent:id,liveWritingNoticeKind:'contest_results' })).toBe(11);
  const official = await ok(left,`${eventPath}/${id}/leaderboard?format=summary`);
  expect(official.groups[0].items.every(row => row.rank === 1 && row.tied)).toBe(true);
  const personal = await member(id,'personal-result',writers[0]);
  expect(personal.evaluation).toMatchObject({ reviewCount:7, averageScore:5, scoreMax:5 });
  expect(personal.competition.placement).toMatchObject({ place:1, tied:true, overall:true });
  await unavailable.send('clock',{ at:+opened.reviewEndsAt+1000 });
  expect((await workshopRequest(unavailable,`${eventPath}/${id}/personal-result`,writers[0])).status).toBe(404);
  const archive = await ok(unavailable,`${eventPath}/archive?organization=contest&view=works`,writers[0]);
  expect(archive.items.some(row => row.id === id)).toBe(false);
  const hrefs = official.groups[0].items.map(row => `${eventPath}/${id}/leaderboard/text/${row.ref}`);
  const docs = await Promise.all(hrefs.map(path => ok(left,path)));
  const index = docs.findIndex(row => textIndex(row.text) === 0);
  await member(id,'leaderboard-consent',writers[0],'PATCH',{ allowed:false });
  expect((await workshopRequest(left,hrefs[index])).status).toBe(404);
  expect(await Achievement.countDocuments({ event:id,valid:true })).toBe(2);
  const invalidated = await Review.findOne({ event:id,submission:texts.find(row => owner.get(String(row._id)) === 1)._id,community:true,status:'completed' }).lean();
  await ok(left,`${adminPath}/${id}/reviews/${invalidated.assignment}/moderation`,admin,'PATCH',{ action:'invalidate',reason });
  expect((await workshopRequest(left,`${eventPath}/${id}/leaderboard?format=summary`)).status).toBe(404);
  expect((await workshopRequest(left,`${adminPath}/${id}/achievements`,admin,'POST',{
    revision:(await detail(id)).revision,reason })).status).toBe(409);
  await control(id,'reviews','contest_no_trophy');
  await control(id,'reviews','publish');
  expect(await Result.countDocuments({ event:id,version:(await detail(id)).reviewResultVersion,rank:1 })).toBe(0);
  await ok(left,`${adminPath}/${id}/leaderboard`,admin,'POST',{ revision:(await detail(id)).revision });
  expect(await ok(left,`${eventPath}/${id}/leaderboard?format=summary`)).toMatchObject({ groups:[], withoutTrophy:true });
},90000);

it('allows a small round to close without a trophy when no text qualifies', async () => {
  const [fresh,...people] = await cluster.accounts(4,['admin']);
  const former = admin;
  admin = fresh;
  const event = await create(baseline+90*minute,3);
  const { id,start } = event;
  await liveFirst(event,people);
  const rows = await Review.find({ event:id }).lean();
  expect(rows).toHaveLength(6);
  for (const row of rows) {
    const who = people.find(reader => reader.id === String(row.reviewer));
    await member(id,`reviews/${row.assignment}`,who,'PUT',{ action:'complete',revision:row.revision,requestId:randomUUID(),scores:score(2) });
  }
  await clock(start+2*minute+2000);
  await member(id,'reviews',people[0]);
  const { tournament,revision } = await ok(left,`${adminPath}/${id}/reviews`,admin);
  expect(tournament).toMatchObject({ admitted:0,categories:{ A:0,B:0,C:0,D:3,E:0 } });
  expect((await workshopRequest(left,`${adminPath}/${id}/reviews`,admin,'POST',{ revision,action:'contest_open_community',reason })).status).toBe(409);
  await control(id,'reviews','contest_no_trophy');
  await control(id,'reviews','publish');
  expect(await Achievement.countDocuments({ event:id })).toBe(0);
  admin = former;
},90000);

it('spreads hundreds of active leases across two processes and recovers leases across restart', async () => {
  const former = admin;
  const [fresh,...readers] = await cluster.accounts(201,['admin']);
  admin = fresh;
  const { id,start } = await create(baseline+2*60*minute,200,15);
  await control(id,'status','announce');
  await clock(start);
  await Event.updateOne({ _id:id },{ $set:{ status:'reviewing', contestCommunityAt:new Date(start), reviewEndsAt:new Date(start+7*contestDay), reviewPoolAt:new Date(start) } });
  const userIds = readers.map(user => user.id);
  await Participant.insertMany(userIds.map(user => ({ event:id,user,status:'confirmed',firstRequestedAt:new Date(start),
    leaderboardConsent:{ allowed:true,changedAt:new Date(start),noticeVersion:2 },contestCommunityConsent:new Date(start) })));
  await Text.insertMany(userIds.map((user,index) => ({ event:id,user,anonymousCode:`Sentetik ${index}`,reviewGroup:1,
    submission:{ text:`Yalıtılmış metin ${index}.`,kind:'early' },contestQualification:{ category:'A',admitted:true,count:5,sum:100 } })));
  const started = performance.now();
  const assigned = await Promise.all(readers.map((who,index) => member(id,'community/assignment',who,'POST',{ noticeVersion:1 },index%2 ? left:right)));
  expect(assigned.every(({ item },index) => item && item.text !== `Yalıtılmış metin ${index}.`)).toBe(true);
  const leaseCounts = await Review.aggregate([{ $match:{ event:new Types.ObjectId(id), communityOpen:true } }, { $group:{ _id:'$submission',count:{ $sum:1 } } }]);
  expect(leaseCounts.length).toBeGreaterThanOrEqual(199);
  const counts = [...leaseCounts.map(row => row.count), ...Array(200-leaseCounts.length).fill(0)];
  expect(Math.max(...counts)).toBeLessThanOrEqual(2);
  process.stdout.write(`CONTEST-HTTP ${JSON.stringify({ requests:assigned.length,min:Math.min(...counts),max:Math.max(...counts),average:counts.reduce((sum,count) => sum+count,0)/counts.length,elapsedMs:Math.round(performance.now()-started) })}\n`);
  expect(await Review.countDocuments({ event:id,status:'completed' })).toBe(0);
  await right.kill(); right = await cluster.spawn(flags); await clock(start+21*minute);
  const newItem = (await member(id,'community/assignment',readers[0],'POST',{ noticeVersion:1 },right)).item;
  expect(newItem.assignment).not.toBe(assigned[0].item.assignment);
  expect(await Review.countDocuments({ event:id,communityOpen:true })).toBe(1);
  expect((await workshopRequest(left,`${eventPath}/${id}/community/${assigned[0].item.assignment}`,readers[0],'PUT',{
    requestId:randomUUID(),scores:score(5) })).status).toBe(404);
  admin = former;
},90000);
