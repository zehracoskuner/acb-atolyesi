import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import User from '../../models/User.js';
import { newTermsAcceptance } from '../../config/terms.js';
import { createNativeSession } from '../../services/authSession.js';

const entry = fileURLToPath(new URL('./liveWritingAcceptanceServer.mjs', import.meta.url));
const osEnvironment = new Set(['PATH','SYSTEMROOT','WINDIR','TEMP','TMP','COMSPEC','PATHEXT','USERPROFILE','APPDATA','LOCALAPPDATA']);
export const eventPath = '/api/live-writing-events';
export const adminPath = '/api/admin/live-writing-events';
export const moderatorPath = '/api/moderator/live-writing-events';
export const key = (extra = {}) => ({ requestId: randomUUID(), scheduleVersion: 1, ...extra });
export const minute = 60_000;
export const uid = row => String(row._id);

export async function isolatedWorkshop() {
  const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 }, binary: {
    version: '7.0.14', downloadDir: fileURLToPath(new URL('../../node_modules/.cache/mongodb-binaries', import.meta.url)),
  } });
  const uri = replica.getUri();
  if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/\?replicaSet=[a-z0-9_-]+$/i.test(uri)) throw new Error('Isolated loopback expected');
  const dbName = `lw_acceptance_${randomUUID().replaceAll('-', '')}`;
  const secret = randomUUID().repeat(2);
  const priorSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = secret;
  const processes = [];
  function message(child, match) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { cleanup(); reject(Error('Fixture IPC timeout')); }, 20000);
      const exit = code => { cleanup(); reject(Error(`Fixture exited: ${code}`)); };
      const listener = result => { if (match(result)) { cleanup(); result.error ? reject(Error(result.error)) : resolve(result); } };
      const cleanup = () => { clearTimeout(timer); child.off('message', listener); child.off('exit', exit); };
      child.on('message', listener); child.once('exit', exit);
    });
  }
  async function spawn({ backlog, pilot = false, contest, tournament = false, managed = false } = {}) {
    const child = fork(entry, [], {
      execArgv: ['--experimental-strip-types'], stdio: ['ignore','ignore','inherit','ipc'],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => osEnvironment.has(name.toUpperCase()))),
        JWT_SECRET: secret, CHAPTER_TEST_MONGO_URI: uri, LIVE_WRITING_ACCEPTANCE_DB: dbName,
        LIVE_WRITING_ACCEPTANCE: 'synthetic-only', NODE_ENV: 'test', CLIENT_URL: 'http://localhost:5173',
        LIVE_WRITING_EVENTS_ENABLED: 'true', LIVE_WRITING_RESULT_EXTRAS_ENABLED: 'true',
        ...(pilot && { LIVE_WRITING_MEETUP_PILOT_ENABLED: 'true' }),
        ...(typeof contest === 'boolean' && { LIVE_WRITING_CONTEST_ENABLED: String(contest) }),
        ...(tournament && { LIVE_WRITING_CONTEST_TOURNAMENT_ENABLED: 'true' }),
        ...(managed && { LIVE_WRITING_MANAGED_FIXTURE: 'true' }),
        LIVE_WRITING_DISCOVERY_SHADOW_ENABLED: 'false', ...(backlog && { LIVE_WRITING_FIXTURE_BACKLOG: String(backlog) }) },
    });
    processes.push(child);
    const { port } = await message(child, result => result.port);
    function send(command, values) {
      const id = randomUUID();
      const reply = message(child, result => result.id === id);
      child.send({ id, command, ...values });
      return reply;
    }
    return {
      base: `http://127.0.0.1:${port}`, pid: child.pid, send,
      fault: async run => {
        // Register the fault listener before the request can execute.
        const reached = message(child, result => result.reached === run);
        await send('fault', { run });
        return { reached };
      },
      kill: async () => { const exited = once(child, 'exit'); child.kill(); await exited; },
    };
  }
  async function accounts(count, roles = []) {
    const prefix = randomUUID().slice(0, 8);
    const users = await User.insertMany(Array.from({ length: count }, (_, index) => ({
      email: `acceptance-${prefix}-${index}@example.test`, kullaniciAdi: `Sentetik-${prefix}-${index}`,
      role: roles[index] ?? 'user', birthYear: 1990, profileComplete: true, ...newTermsAcceptance(),
    })));
    const tokens = [];
    for (let index = 0; index < count; index += 40) {
      tokens.push(...await Promise.all(users.slice(index, index + 40).map(user => createNativeSession(user))));
    }
    return users.map((account, index) => ({ id: uid(account), name: account.kullaniciAdi, token: tokens[index] }));
  }
  async function close() {
    try {
      await Promise.allSettled(processes.filter(child => child.exitCode === null && child.signalCode === null).map(async child => {
        const exited = once(child, 'exit'); child.kill(); await exited;
      }));
      await mongoose.disconnect();
    } finally {
      if (priorSecret === undefined) delete process.env.JWT_SECRET;
      else process.env.JWT_SECRET = priorSecret;
      await replica.stop();
    }
  }
  try {
    await mongoose.connect(uri, { dbName });
    return { spawn, accounts, close, backupSource: { uri, dbName } };
  } catch (error) { await close(); throw error; }
}

export async function workshopRequest(node, path, account, method = 'GET', body) {
  const response = await fetch(node.base + path, {
    method, redirect: 'error', signal: AbortSignal.timeout(30000),
    headers: { ...(account && { Authorization: `Bearer ${account.token}` }), ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const data = response.headers.get('Content-Type')?.startsWith('application/zip')
    ? Buffer.from(await response.arrayBuffer()) : await response.json().catch(() => null);
  return { status: response.status, data, headers: response.headers };
}
