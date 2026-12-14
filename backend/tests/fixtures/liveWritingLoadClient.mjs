import http from 'node:http';
import { performance } from 'node:perf_hooks';

if (!process.send || process.env.LIVE_WRITING_ACCEPTANCE !== 'synthetic-only') throw new Error('Local fixture IPC is required.');
const agent = new http.Agent({ keepAlive: true, maxSockets: 64 });
async function fetchRequest(item, run) {
  const start = performance.now();
  try {
    const response = await fetch(item.base + item.path, { method: item.method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${item.token}`, 'X-Local-Load-Run': run, ...(item.body && { 'Content-Type': 'application/json' }) },
      ...(item.body && { body: JSON.stringify(item.body) }) });
    await response.arrayBuffer();
    return { status: response.status, ms: performance.now() - start };
  } catch (error) { return { status: error.cause?.code ?? error.name, ms: performance.now() - start }; }
}
function perform(item, agentMode, run) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(item.base) || !item.path.startsWith('/api/')) throw Error('Loopback API only');
  if (agentMode === 'fetch') return fetchRequest(item, run);
  return new Promise(resolve => {
    const start = performance.now();
    const body = item.body ? JSON.stringify(item.body) : undefined;
    const done = (status, data) => resolve({ status, ms: performance.now() - start, ...(item.keep && { data }) });
    const req = http.request(item.base + item.path, { method: item.method ?? 'GET', agent: agentMode === 'pooled' ? agent : false,
      headers: { Authorization: `Bearer ${item.token}`, 'X-Local-Load-Run': run,
        ...(body && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }) } }, res => {
      let content = '';
      if (item.keep) res.on('data', chunk => { content += chunk; });
      else res.resume();
      res.once('aborted', () => done('RESPONSE_ABORTED'));
      res.once('end', () => {
        let data;
        if (item.keep) { try { data = JSON.parse(content); } catch { data = null; } }
        done(res.statusCode, data);
      });
    });
    const time = setTimeout(() => req.destroy(Object.assign(new Error('Fixture request deadline'), { code: 'DEADLINE' })), 30000);
    req.once('close', () => clearTimeout(time));
    req.once('error', error => done(error.code || error.name));
    req.end(body);
  });
}
process.on('message', async ({ id, items, agentMode, run }) => {
  const start = performance.now(), cpu = process.cpuUsage();
  const rows = await Promise.all(items.map(item => perform(item, agentMode, run)));
  process.send({ id, rows, elapsedMs: performance.now() - start, cpu: process.cpuUsage(cpu), rss: process.memoryUsage.rss() });
});
