import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import Event from '../models/LiveWritingEvent.js';
import Text from '../models/LiveWritingText.js';
import { LiveWritingParticipant as Participant } from '../models/LiveWritingParticipation.js';
import { LiveWritingReview as Review, LiveWritingResult as Result } from '../models/LiveWritingReview.js';
import { LiveWritingSubmissionReceipt as Receipt } from '../models/LiveWritingSubmissionReceipt.js';
import Award from '../models/LiveWritingAchievement.js';
import Work from '../models/Work.js';
import Chapter from '../models/Chapter.js';
import { scoringV1 } from '../config/liveWritingEvents.js';
import { adminPath, eventPath, isolatedWorkshop, key, minute, workshopRequest } from '../tests/fixtures/liveWritingAcceptanceHarness.mjs';

const continuous = process.argv.includes('--sustained');
const compareFetch = process.argv.includes('--compare-fetch');
const compareBacklog = process.argv.includes('--compare-backlog');
const scales = [15,50,100,150,300,500,1000];
const log = value => process.stdout.write(JSON.stringify(value) + '\n');
let cluster, node, client;
const mb = n => Math.round(n / 1048576 * 10) / 10;
const round = x => Math.round(x * 10) / 10;
function summarize(durations) {
  if (!durations.length) return null;
  const values = durations.toSorted((a,b) => a-b);
  const at = p => round(values[Math.ceil(values.length*p)-1]);
  return { mean: round(values.reduce((a,b) => a+b,0)/values.length), p50: at(.5), p95: at(.95), p99: at(.99), max: at(1) };
}
function connectionRows(rows) {
  return rows.filter(row => typeof row.status === 'string');
}
async function measure(operation, count, items, agentMode = 'pooled', extra = {}) {
  const run = randomUUID();
  const id = randomUUID();
  const before = await mongoose.connection.db.admin().serverStatus();
  const serverBefore = await node.send('metrics', { run });
  const response = new Promise((resolve,reject) => {
    const timer = setTimeout(() => { client.off('message', listener); reject(Error('Load worker timeout')); }, 45000);
    const listener = value => { if (value.id === id) { clearTimeout(timer); client.off('message', listener); resolve(value); } };
    client.on('message', listener);
  });
  client.send({ id, items, agentMode, run });
  const result = await response;
  const serverAfter = await node.send('metrics', { run });
  const after = await mongoose.connection.db.admin().serverStatus();
  const statuses = Object.fromEntries([...Map.groupBy(result.rows,row => row.status)].map(([status,values]) => [status, values.length]));
  const succeeded = result.rows.filter(row => row.status >= 200 && row.status < 300);
  const errors = connectionRows(result.rows);
  const errorRoutes = Object.fromEntries([...Map.groupBy(result.rows.flatMap((row,index) => row.status >= 400 ?
    [items[index].path.replace(/[a-f\d]{24}/g, ':id')] : []), route => route)].map(([route, rows]) => [route, rows.length]));
  log({ operation, count, agentMode, ...extra, statuses, successful: succeeded.length, failed: items.length - succeeded.length, requested: items.length,
    received: serverAfter.stats?.received ?? 0, acceptedTcp: serverAfter.socketCount - serverBefore.socketCount,
    successPct: round(100 * succeeded.length / items.length),
    okMs: summarize(succeeded.map(row=>row.ms)), networkErrorMs: summarize(errors.map(row=>row.ms)),
    httpErrorMs: summarize(result.rows.filter(row=>row.status >= 400).map(row=>row.ms)), errorRoutes,
    elapsedMs: round(result.elapsedMs), rps: round(1000 * succeeded.length / result.elapsedMs),
    serverCpuMs: round((serverAfter.cpu.user - serverBefore.cpu.user + serverAfter.cpu.system - serverBefore.cpu.system) / 1000),
    clientCpuMs: round((result.cpu.user + result.cpu.system) / 1000), serverRssMiB: mb(serverAfter.rss), clientRssMiB: mb(result.rss),
    mongoRssMiB: after.mem.resident, httpPeakInFlight: serverAfter.peak,
    db: Object.fromEntries(['query','insert','update','command'].map(k => [k, after.opcounters[k]-before.opcounters[k]])),
    transactions: { committed: after.transactions.totalCommitted-before.transactions.totalCommitted, aborted: after.transactions.totalAborted-before.transactions.totalAborted } });
  return result.rows;
}

const item = (account, path, method, body, keep = false) => ({ base: node.base, token: account.token, path, method, body, keep });
const eventItem = (account, event, route, method, body, keep) => item(account, `${eventPath}/${event._id}/${route}`, method, body, keep);
const verdict = (rows, expected) => rows.length === expected && rows.every(row => row.status === 200);
function requirePassing(rows, count, phase) { if (!verdict(rows, count)) throw Error(`Stopped at ${phase} / ${count}`); }
async function event({ status = 'writing', duration = 15, capacity = 150 } = {}) {
  const at = new Date(), end = new Date(+at + duration * minute);
  return Event.create({ name: 'Birlikte Yazıyoruz · Sentetik yük', type: 'scored', status,
    startsAt: status === 'writing' ? at : new Date(+at + 60*minute),
    announcedAt: new Date(+at - minute), registrationOpensAt: new Date(+at - minute), registrationClosesAt: new Date(+at + 30*minute),
    ...(status === 'writing' && { approvedAt: at, writingStartedAt: at, writingEndsAt: end, submissionEndsAt: end }),
    exercise: { title: 'Pencere', prompt: 'Sentetik yönerge' }, settings: { totalCapacity: capacity, groupCapacity: 15, maxWords: 30,
      reviewMinutes: 5, targetReviews: 5, minRankingReviews: 3 }, scoring: scoringV1, timeZone: 'UTC',
    requestId: randomUUID(), requestHash: 'isolated-load' });
}
async function room(users, duration) {
  const workshop = await event({ duration, capacity: users.length });
  const writers = users.map(() => randomUUID());
  await Participant.insertMany(users.map(user => ({ event: workshop._id, user: user.id, status: 'confirmed',
    firstRequestedAt: workshop.startsAt, enteredWritingAt: workshop.startsAt, attendance: { at: workshop.startsAt, kind: 'on_time' } })));
  await Text.insertMany(users.map((user,index) => ({ event: workshop._id, user: user.id, revision: 1, writerId: writers[index],
    anonymousCode: randomUUID() })));
  return { workshop, writers };
}
async function adminCall(admin, path, method, body) {
  const response = await workshopRequest(node, path, admin, method, body);
  assert.equal(response.status, 200, response.data?.message);
  return response.data;
}
async function finishEvent(admin, workshop, users, scoreAll = true) {
  const path = `${adminPath}/${workshop._id}`;
  await node.send('clock', { at: +workshop.writingEndsAt + 1 });
  const pool = await adminCall(admin, path+'/live');
  assert.ok(pool.finalizedAt);
  await adminCall(admin, path+'/reviews','POST',{ action:'open',revision:pool.revision });
  const reviewed = await Event.findById(workshop._id).lean();
  const rows = await Review.find({ event:workshop._id }).lean();
  const accounts = new Map(users.map(who=>[who.id,who]));
  const assignments = scoreAll ? rows : [...Map.groupBy(rows,row=>String(row.reviewer)).values()].map(list=>list[0]);
  const jobs = assignments.map(row => eventItem(accounts.get(String(row.reviewer)),workshop,`reviews/${row.assignment}`,'PUT',
    { action:'complete',revision:0,requestId:randomUUID(),scores:Object.fromEntries(scoringV1.criteria.map(({id})=>[id,4])) }));
  for (let run=0;run<jobs.length;run+=users.length) {
    const slice=jobs.slice(run,run+users.length);
    requirePassing(await measure('review-save',users.length,slice,'pooled',{ batch:run/users.length+1 }),slice.length,'review-save');
  }
  await node.send('clock',{at:+reviewed.reviewEndsAt+1});
  await adminCall(admin,path+'/live');
  const closed = await Event.findById(workshop._id).lean();
  assert.equal(closed.status,'results_review');
  requirePassing(await measure('finalize-results',users.length,[item(admin,path+'/reviews','POST',{ action:'finalize',revision:closed.revision })]),1,'finalize-results');
  const finalized=await Event.findById(workshop._id).lean();
  await adminCall(admin,path+'/reviews','POST',{ action:'publish',revision:finalized.revision });
  requirePassing(await measure('personal-results',users.length,users.map(who=>eventItem(who,workshop,'results'))),users.length,'personal-results');
  const archiveAndRoom = [item(admin,path+'/archive/download?type=full'),...users.map(who=>eventItem(who,workshop,'archive'))];
  requirePassing(await measure('archive-with-member-reads',users.length,archiveAndRoom),archiveAndRoom.length,'archive');
  const submissions = await Text.countDocuments({ event:workshop._id,'submission.text':{$type:'string'} });
  const results = await Result.countDocuments({event:workshop._id,version:1});
  const receipts = await Receipt.countDocuments({event:workshop._id});
  const duplicates = Object.fromEntries(await Promise.all([
    ['submission',Text,{user:'$user'}],['result',Result,{submission:'$submission',version:'$version'}],['award',Award,{user:'$user',kind:'$kind'}],
  ].map(async ([name,model,group])=>[name,(await model.aggregate([{ $match:{event:workshop._id} },{ $group:{ _id:group,n:{$sum:1} } },{ $match:{n:{$gt:1}} }])).length])));
  assert.equal(submissions,users.length);
  assert.equal(results,users.length);
  assert.equal(receipts,0);
  assert.ok(Object.values(duplicates).every(n=>n===0));
  log({ operation:'integrity',count:users.length,submissions,results,receipts,duplicates,awards:await Award.countDocuments({event:workshop._id}) });
  await node.send('clock');
}

async function sustained(admin, users) {
  const { workshop,writers } = await room(users,15);
  const revision=users.map(()=>1);
  const sent=users.map(()=>0);
  const ended=+workshop.writingEndsAt;
  const started=+workshop.writingStartedAt;
  let skipped=0,disconnected=0;
  log({ operation:'continuous-start',count:users.length, plannedSeconds:900 });
  for (let roundNo=0;Date.now()<ended-4000;roundNo++) {
    const target=started+roundNo*8000;
    await delay(Math.max(0,target-Date.now()));
    if (Date.now()>=ended-4000) break;
    const active=users.map((who,index)=>({who,index})).filter(({index})=>{
      if ((index+roundNo)%5===0) { skipped++; return false; }
      if (index<2 && [36,37,38].includes(roundNo)) { disconnected++; return false; }
      return true;
    });
    await Promise.all([0,1,2].map(async offset=>{
      await delay(offset*350);
      const slice=active.filter(({index})=>index%3===offset);
      if (!slice.length) return;
      const jobs=slice.map(({who,index})=>eventItem(who,workshop,'draft','PUT',{writerId:writers[index],revision:revision[index],
        text:`Sentetik atölye metni. Yazar ${index+1}, değişiklik ${++sent[index]}.`},true));
      const rows=await measure('continuous-save',users.length,jobs,'pooled',{ batch:roundNo,offset });
      requirePassing(rows,slice.length,'continuous-save');
      for (const [index,entry] of slice.entries()) revision[entry.index]=rows[index].data.text.revision;
    }));
    if (roundNo%4===0) requirePassing(await measure('continuous-status',users.length,users.map(who=>eventItem(who,workshop,'room'))),users.length,'continuous-status');
  }
  await delay(Math.max(0,ended-Date.now()-2500));
  const final=await measure('continuous-final-submit',users.length,users.map((who,index)=>eventItem(who,workshop,'submission','PUT',
    {writerId:writers[index],revision:revision[index],text:`Son dakika sentetik teslim ${index+1}.`,confirmed:true},true)));
  requirePassing(final,users.length,'continuous-final-submit');
  await delay(Math.max(0,ended-Date.now()+20));
  log({ operation:'continuous-end',count:users.length, elapsedMs:Date.now()-started,skippedUnchanged:skipped,simulatedDisconnectSkips:disconnected,
    submittedEarly:final.filter(row=>row.data.outcome==='early').length });
  await finishEvent(admin,workshop,users);
}

async function burst(admin, users) {
  const rooms=[];
  for (let offset=0;offset<users.length;offset+=150) rooms.push((await room(users.slice(offset,offset+150),120)).workshop);
  const work = await Work.create({user:admin.id,title:'Sentetik okuma eseri',status:'published'});
  const chapter = await Chapter.create({work:work._id,title:'Sentetik bölüm',content:'Yerel okuma örneği.',status:'published',order:1});
  await Work.updateOne({ _id: work._id }, { $addToSet: { publishedChapterIds: chapter._id } });
  for (const count of scales) {
    for (const pass of [1,2]) {
      const subset=users.slice(0,count);
      const spec=subset.map((who,index)=>eventItem(who,rooms[Math.floor(index/150)],'room'));
      const reading=await measure('room',count,spec,'burst',{pass});
      if (!verdict(reading,count)) {
        const pooled=await measure('room',count,spec,'pooled',{pass,comparison:true});
        if (!verdict(pooled,count)) return;
      }
      const registration=await event({status:'registration_open',capacity:50});
      const join=subset.map(who=>eventItem(who,registration,'participation/join','POST',key()));
      const joined=await measure('join',count,join,'burst',{pass});
      const received=await Participant.countDocuments({event:registration._id});
      log({operation:'join-integrity',count,pass,successful:joined.filter(row=>row.status===200).length,persisted:received});
      if (!verdict(joined,count)) {
        const parallel=await event({status:'registration_open',capacity:50});
        const recovered=await measure('join',count,subset.map(who=>eventItem(who,parallel,'participation/join','POST',key())),'pooled',{pass,comparison:true});
        if (!verdict(recovered,count)) return;
      }
      const mix=['/api/feed','/api/public/explore',`/api/public/profile/${admin.id}`,`/api/public/works/${work._id}`,
        `/api/public/works/${work._id}/chapters/${chapter._id}`,'/api/notes','/api/notifications'];
      requirePassing(await measure('mixed',count,subset.map((who,index)=>index%3===0 ? spec[index] : item(who,mix[index%mix.length]))),count,'mixed');
    }
    if (count>150) continue;
    const subset=users.slice(0,count);
    const {workshop,writers}=await room(subset,15);
    const drafts=await measure('draft',count,subset.map((who,index)=>eventItem(who,workshop,'draft','PUT',
      {writerId:writers[index],revision:1,text:'Sentetik yazma metni.'},true)));
    requirePassing(drafts,count,'draft');
    const confirmed=await measure('submission',count,subset.map((who,index)=>eventItem(who,workshop,'submission','PUT',
      {writerId:writers[index],revision:drafts[index].data.text.revision,text:'Sentetik nihai teslim.',confirmed:true},true)));
    requirePassing(confirmed,count,'submission');
    assert.ok(confirmed.every(row=>row.data.outcome==='early'));
    await finishEvent(admin,workshop,subset,count<=50);
  }
}

async function fetchComparison(users) {
  const rooms = [];
  for (let offset = 0; offset < users.length; offset += 150) rooms.push((await room(users.slice(offset, offset + 150), 120)).workshop);
  for (const count of [300,500,1000]) {
    const subset = users.slice(0,count);
    const roomRequests = subset.map((who,index)=>eventItem(who,rooms[Math.floor(index/150)],'room'));
    const read = await measure('room',count,roomRequests,'fetch');
    if (!verdict(read,count)) {
      await measure('room',count,roomRequests,'pooled',{comparison:true});
      return;
    }
    const registration = await event({ status:'registration_open',capacity:50 });
    const join = await measure('join',count,subset.map(who=>eventItem(who,registration,'participation/join','POST',key())),'fetch');
    if (!verdict(join,count)) {
      const retry = await event({ status:'registration_open',capacity:50 });
      await measure('join',count,subset.map(who=>eventItem(who,retry,'participation/join','POST',key())),'pooled',{comparison:true});
      return;
    }
  }
}

async function backlogComparison(users) {
  const events = [];
  for (let i = 0; i < users.length; i += 150) events.push((await room(users.slice(i,i+150),120)).workshop);
  for (const backlog of [511,2048]) {
    await node.kill();
    node = await cluster.spawn({ backlog });
    const requests = users.map((who,index)=>eventItem(who,events[Math.floor(index/150)],'room'));
    const actual = await measure('room',users.length,requests,'fetch',{backlog});
    if (!verdict(actual,users.length)) await measure('room',users.length,requests,'pooled',{backlog,comparison:true});
  }
}

try {
  cluster = await isolatedWorkshop();
  node = await cluster.spawn();
  client = fork(fileURLToPath(new URL('../tests/fixtures/liveWritingLoadClient.mjs',import.meta.url)),[], {
    execArgv:[],stdio:['ignore','ignore','inherit','ipc'],env:{...process.env,LIVE_WRITING_ACCEPTANCE:'synthetic-only'},
  });
  const [admin,...users] = await cluster.accounts(continuous ? 16 : compareBacklog ? 501 : 1001,['admin']);
  log({ operation:'environment',platform:process.platform,node:process.version,serverPid:node.pid,clientPid:client.pid,
    mode:continuous ? '15-minute-pilot' : compareFetch ? 'fetch-comparison' : compareBacklog ? 'backlog-comparison' : 'scales' });
  await (continuous ? sustained(admin,users) : compareFetch ? fetchComparison(users) : compareBacklog ? backlogComparison(users) : burst(admin,users));
} finally {
  if (client && client.exitCode === null && client.signalCode === null) { const stopped=once(client,'exit'); client.kill(); await stopped; }
  await cluster?.close();
}
