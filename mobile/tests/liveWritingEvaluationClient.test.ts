import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveEvaluationSession, liveEvaluationApi, type EvaluationPending } from '../../shared/liveWritingEvaluationClient';

const assignment = 'e69a4cfb-245d-4d31-943f-7896a01aae3d';
const account = 'reviewer';
function fixture() {
  let owner: string | null = account;
  let cached: string | null = null;
  let status = 'reviewing';
  let lost = false;
  let wrongReceipt = false;
  let denied = false;
  let storageFull = false;
  let assignmentRemoved = false;
  let revision = 0;
  let receipt: string | null = null;
  let draft: unknown;
  let completions = 0;
  const end = new Date(Date.now() + 60_000).toISOString();
  const request = vi.fn(async (_url: string, method: string, body?: unknown) => {
    if (denied) throw Object.assign(Error('gate'), { status: 404 });
    if (method === 'GET') return {
      status, serverTime: new Date().toISOString(), reviewEndsAt: end, lateEndsAt: null, pausedAt: null, feedbackLimit: 500,
      items: [{ assignment, status: completions ? 'completed' : status === 'reviewing' ? 'pending' : 'expired',
        ...(status === 'reviewing' && { text: 'Önceden yüklenen metin' }), revision, receipt, review: draft }],
    };
    if (assignmentRemoved) throw Object.assign(Error('removed'), { status: 404 });
    const command = body as { action: string; requestId: string; revision: number; feedback?: string };
    if (status !== 'reviewing' || command.revision !== revision) throw Object.assign(Error('conflict'), { status: 409 });
    revision++;
    receipt = command.requestId;
    draft = { scores: [], feedback: command.feedback || '' };
    if (command.action === 'complete') completions++;
    if (lost) { lost = false; throw Error('Yanıt kayboldu'); }
    if (wrongReceipt) { wrongReceipt = false; return { revision, receipt:'different-command', status:'completed', review:draft }; }
    return { revision, receipt, status: completions ? 'completed' : 'draft', review: draft };
  });
  const create = (user = account) => createLiveEvaluationSession({ account: user, eventId: 'event', uuid: randomUUID,
    storage: { read: async () => cached, write: value => {
      if (storageFull) throw Error('Yerel depolama dolu');
      cached = value;
    }, clear: () => { cached = null; } },
    activeAccount: () => owner, endpoint: liveEvaluationApi(async <T>(path: string, method: string, body?: unknown) =>
      await request(path, method, body) as T, 'event'), monotonic: Date.now });
  return { create, request, cached: () => cached, completions: () => completions, loseResponse: () => { lost = true; },
    replaceResponseReceipt: () => { wrongReceipt = true; },
    closePhase: () => { status = 'results_review'; }, revoke: () => { denied = true; }, switchAccount: () => { owner = 'different'; },
    updateFromAnotherDevice: () => { revision++; receipt = randomUUID(); },
    fillStorage: () => { storageFull = true; }, removeAssignment: () => { assignmentRemoved = true; } };
}

describe('Çevrimdışı değerlendirme istemcisi', () => {
  afterEach(() => vi.useRealTimers());

  it('recovers only loaded text and a pending draft and sends a single completion after reconnect', async () => {
    vi.useFakeTimers();
    const test = fixture();
    const first = test.create();
    await first.start();
    first.setConnected(false);
    await first.stage(assignment, 'draft', { scores: { exercise_fit: 1 } });
    await first.stage(assignment, 'draft', { feedback: 'Yerel taslak' });
    expect(() => first.stage('missing', 'draft', { feedback: 'Görülmedi' })).toThrow();
    await first.close();
    const reopened = test.create();
    reopened.setConnected(false);
    await reopened.start();
    expect(reopened.snapshot().sample?.items[0]?.text).toBe('Önceden yüklenen metin');
    expect(reopened.snapshot().pending[assignment]?.feedback).toBe('Yerel taslak');
    expect(reopened.snapshot().pending[assignment]?.scores).toEqual({ exercise_fit: 1 });
    await reopened.stage(assignment, 'complete', { feedback: 'Son sürüm' });
    test.loseResponse();
    reopened.setConnected(true);
    await reopened.refresh();
    expect(reopened.snapshot().pending[assignment]?.action).toBe('complete');
    await reopened.refresh();
    expect(reopened.snapshot().pending[assignment]).toBeUndefined();
    expect(test.completions()).toBe(1);
    await reopened.close();
  });

  it('restores both optional feedback sections and sends them once without a second text field', async () => {
    const test = fixture();
    const first = test.create();
    await first.start();
    first.setConnected(false);
    await first.stage(assignment, 'draft', { feedbackParts: { liked:'Açılış' } });
    await first.stage(assignment, 'draft', { feedbackParts: { improve:'Son imge' } });
    await first.close();

    const reopened = test.create();
    reopened.setConnected(false);
    await reopened.start();
    await reopened.stage(assignment, 'complete');
    const draft = reopened.snapshot().pending[assignment];
    expect(draft?.feedbackParts).toEqual({ liked:'Açılış', improve:'Son imge' });
    expect(draft).not.toHaveProperty('feedback');
    reopened.setConnected(true);
    await reopened.refresh();
    expect(test.completions()).toBe(1);
    expect(test.request.mock.calls.filter(([,method]) => method === 'PUT')).toHaveLength(1);
    await reopened.close();
  });

  it('waits for the matching completion receipt when a response names a different command', async () => {
    const test = fixture();
    const session = test.create();
    await session.start();
    test.replaceResponseReceipt();
    await session.stage(assignment,'complete',{ feedback:'Doğrulanacak taslak' });
    await session.refresh();
    expect(session.snapshot().pending[assignment]?.action).toBe('complete');
    await session.refresh();
    expect(session.snapshot().pending[assignment]).toBeUndefined();
    expect(test.completions()).toBe(1);
    await session.close();
  });

  it('keeps conflicting drafts local and strips text at the last validated deadline', async () => {
    vi.useFakeTimers();
    const test = fixture();
    const session = test.create();
    await session.start();
    session.setConnected(false);
    await session.stage(assignment, 'complete', { feedback: 'Çevrimdışı' });
    test.updateFromAnotherDevice();
    session.setConnected(true);
    await session.refresh();
    expect(session.snapshot().conflicts).toContain(assignment);
    expect(test.completions()).toBe(0);
    session.setConnected(false);
    await vi.advanceTimersByTimeAsync(60_001);
    expect(session.snapshot().sample?.items[0]?.text).toBeUndefined();
    expect(test.cached()).not.toContain('Önceden yüklenen metin');
    test.closePhase();
    session.setConnected(true);
    await session.refresh();
    expect(session.snapshot().pending[assignment]?.feedback).toBe('Çevrimdışı');
    expect(test.completions()).toBe(0);
    await session.close();
  });

  it('validates account, clears revoked caches and rejects stale phase writes', async () => {
    vi.useFakeTimers();
    const test = fixture();
    const session = test.create();
    await session.start();
    test.revoke();
    await session.refresh();
    expect(session.snapshot().sample).toBeNull();
    expect(test.cached()).toBeNull();
    test.switchAccount();
    expect(() => session.stage(assignment, 'draft')).toThrow();
    await session.close(true);
    const different = test.create('different');
    different.setConnected(false);
    await different.start();
    expect(different.snapshot().sample).toBeNull();
    await different.close();
  });

  it('reports local quota failure and still saves a pending completion when online', async () => {
    vi.useFakeTimers();
    const test = fixture();
    const session = test.create();
    await session.start();
    session.setConnected(false);
    test.fillStorage();
    await expect(session.stage(assignment, 'complete', { feedback: 'Cihazda yer yok' })).rejects.toThrow('Yerel depolama dolu');
    expect(session.snapshot().pending[assignment]?.feedback).toBe('Cihazda yer yok');
    session.setConnected(true);
    await session.refresh();
    expect(test.completions()).toBe(1);
    expect(session.snapshot().pending[assignment]).toBeUndefined();
    await session.close();
  });

  it('preserves authored feedback if the assignment vanishes during synchronization', async () => {
    vi.useFakeTimers();
    const test = fixture();
    const session = test.create();
    await session.start();
    session.setConnected(false);
    await session.stage(assignment, 'draft', { feedback: 'Cihaza kaydedilen yorum' });
    test.removeAssignment();
    session.setConnected(true);
    await session.refresh();
    expect(session.snapshot().conflicts).toContain(assignment);
    expect(session.snapshot().sample?.items[0]?.text).toBeUndefined();
    expect(session.snapshot().pending[assignment]?.feedback).toBe('Cihaza kaydedilen yorum');
    expect(test.cached()).toContain('Cihaza kaydedilen yorum');
    await session.close();
  });

  it('keeps authored fields and scores when authorization clears a separate temporary text record', async () => {
    let activeAccount = account;
    let raw: string | null = null;
    let durable: EvaluationPending = {};
    let denied = false;
    const open = (user:string) => createLiveEvaluationSession({ account:user,eventId:'event',uuid:randomUUID,
      activeAccount:() => activeAccount,
      storage:{
        read:async () => raw, write:value => { raw = value; }, clear:() => { raw = null; },
        writePending:async value => { durable = JSON.parse(JSON.stringify(value)); },
      },
      endpoint:liveEvaluationApi(async <T>() => {
        if (denied) throw Object.assign(Error('lost access'),{ status:403 });
        return { status:'reviewing',serverTime:new Date().toISOString(),reviewEndsAt:new Date(Date.now()+60_000).toISOString(),
          items:[{ assignment,status:'pending',text:'Yalnızca ödünç alınmış metin',revision:0 }] } as T;
      },'event'),
    });
    const session = open(account);
    await session.start();
    const parts = { liked:'Kısa sahne.', improve:'Paragraf sonu.' };
    await session.stage(assignment,'draft',{ feedbackParts:parts,scores:{ exercise_fit:3 } },{ auto:true });
    denied = true;
    await session.refresh();
    await session.close(true);
    expect(raw).toBeNull();
    expect(durable[assignment]).toMatchObject({ feedbackParts:parts,scores:{ exercise_fit:3 } });
    expect(JSON.stringify(durable)).not.toContain('ödünç alınmış');
    activeAccount = 'other';
    expect(session.snapshot().pending).toEqual({});
  });
});
