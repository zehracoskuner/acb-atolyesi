import { beforeEach, expect, it, vi } from 'vitest';
import { characterFields, characterPatch, relationMeta, relationPerspective, relationshipBody, saveCharacter, saveCharacterPosition } from '../src/characters';
import { centerOf, draggedPosition, edgeShape, fitView, initialMapView, layoutPositions, mapViewportCenter, pinchView, READING_SCALE, screenPoint } from '../src/characterMapGeometry';
const request = vi.hoisted(() => vi.fn());
vi.mock('../src/api', () => ({ api: request }));
const original = { _id: 'a', name: 'Ada', role: 'Tanık', color: '#abcdef', notes: 'Eski', x: 812, y: 411, faction: 'Kuzey', tagline: 'Bir ses' };
beforeEach(() => request.mockReset());
it('opens a wide map at a readable node and keeps the full overview available', () => {
  const points = [{ x: 160, y: 100 }, { x: 3780, y: 3800 }];
  const fit = fitView(points, 320, 650, 104, 96);
  const view = initialMapView(points, 320, 650, 104, 96, points[1]);
  const center = mapViewportCenter(320, 650, 104, 96);
  const target = centerOf(points[1]!);
  expect(view.s).toBe(READING_SCALE);
  expect(view.tx + target.x * view.s).toBeCloseTo(center.x);
  expect(view.ty + target.y * view.s).toBeCloseTo(center.y);
  expect(fit.tx + points[0]!.x * fit.s).toBeGreaterThan(0);
  expect(fit.tx + (points[1]!.x + 126) * fit.s).toBeLessThan(320);
  expect(points[1]).toEqual({ x: 3780, y: 3800 });
});
it('zooms in both directions about the moving midpoint without shifting the world anchor', () => {
  const view = { s: 1.1, tx: -160, ty: -90 };
  const start = { x: 120, y: 214 }, end = { x: 145, y: 251 };
  const zoom = pinchView(view, start, end, 1.6);
  expect(zoom.s).toBeGreaterThan(view.s);
  expect((end.x - zoom.tx) / zoom.s).toBeCloseTo((start.x - view.tx) / view.s);
  expect((end.y - zoom.ty) / zoom.s).toBeCloseTo((start.y - view.ty) / view.s);
  expect(pinchView(zoom, end, start, 1 / 1.6)).toMatchObject({ s: expect.closeTo(view.s), tx: expect.closeTo(view.tx), ty: expect.closeTo(view.ty) });
});
it('sends only changed editable fields with the owning work, preserving position and hidden metadata', async () => {
  await saveCharacter('work-A', { ...characterFields(original), notes: 'Yeni\nnot' }, original);
  expect(request).toHaveBeenCalledWith('/characters/a', 'PATCH', { workId: 'work-A', notes: 'Yeni\nnot' });
  expect(characterPatch(characterFields(original), characterFields(original))).toEqual({});
});
it('never creates a blank character and omits optional empty fields', async () => {
  await expect(saveCharacter('work-A', characterFields())).rejects.toThrow('adı'); expect(request).not.toHaveBeenCalled();
  await saveCharacter('work-B', { ...characterFields(), name: ' İpek ' });
  expect(request).toHaveBeenCalledWith('/characters', 'POST', { workId: 'work-B', name: 'İpek' });
});
it('preserves the draft and propagates failed saves for retry', async () => {
  const draft = { ...characterFields(original), notes: 'Kaybolmasın' }; request.mockRejectedValueOnce(new Error('offline'));
  await expect(saveCharacter('work-A', draft, original)).rejects.toThrow('offline'); expect(draft.notes).toBe('Kaybolmasın');
  request.mockResolvedValueOnce({ item: { ...original, ...draft } }); await saveCharacter('work-A', draft, original); expect(request).toHaveBeenCalledTimes(2);
});
it('keeps custom keys, swaps incoming endpoints and preserves strength and description', () => {
  const body = relationshipBody('work-A', 'a', 'b', 'custom_123', 'incoming', 5, ' Bir sır ');
  expect(body).toEqual({ workId: 'work-A', from: 'b', to: 'a', type: 'custom_123', directed: true, strength: 5, label: 'Bir sır' });
  expect(relationPerspective({ ...body, _id: 'r' }, 'a')).toEqual({ otherId: 'b', direction: 'Gelen ilişki' });
  expect(relationPerspective({ ...body, _id: 'r', directed: false }, 'b').direction).toBe('Karşılıklı');
  expect(() => relationshipBody('w', 'a', 'a', 'love', 'mutual', 3, '')).toThrow();
});

it('uses a readable relationship name and groups aliases of the same type', () => {
  expect(relationMeta('custom_aile_67dhdsjd')).toMatchObject({ label: 'Aile', key: 'family' });
  expect(relationMeta('family')).toMatchObject({ label: 'Aile', key: 'family' });
  expect(relationMeta('custom_birlikte_buyumek_1731323', 'Birlikte büyümek')).toMatchObject({ label: 'Birlikte büyümek' });
  expect(relationMeta('custom_123').label).toBe('Özel bağ');
});

it('persists only the dragged position with the owning work', async () => {
  await saveCharacterPosition('work-A', 'a/b', 520, 310);
  expect(request).toHaveBeenCalledWith('/characters/a%2Fb/position', 'PATCH', { workId: 'work-A', x: 520, y: 310 });
});

it('keeps saved and overlapping positions and separates old records with a shared default', () => {
  const characters = [{ _id: 'a', x: 240, y: 200 }, { _id: 'b', x: 240, y: 200 },
    { _id: 'c', x: -220, y: 4600, positionMode: 'manual' }, { _id: 'd', x: -220, y: 4600, positionMode: 'manual' }];
  const positions = layoutPositions(characters);
  expect(positions.a).toEqual({ x: 240, y: 200 });
  expect(positions.b).toEqual({ x: 96, y: 96 });
  expect(positions.c).toEqual({ x: -220, y: 4600 });
  expect(positions.d).toEqual(positions.c);
});

it.each([0.2, 1, 2.5])('keeps a drag in step with the finger at scale %s beyond the old world bounds', s => {
  const origin = { x: -120, y: 4130 };
  const camera = { tx: 120, ty: 70, s };
  const movement = { x: -30, y: 42 };
  const target = draggedPosition(origin, movement, s);
  const start = screenPoint(origin, camera);
  const end = screenPoint(target, camera);
  expect(target.x).toBeLessThan(0);
  expect(target.y).toBeGreaterThan(4000);
  expect(end.x - start.x).toBeCloseTo(movement.x);
  expect(end.y - start.y).toBeCloseTo(movement.y);
});

it('draws a finite path when one character is dragged onto another', () => {
  const point = { x: 240, y: 200 };
  const directed = edgeShape(point, point, true);
  expect(directed.d).not.toMatch(/NaN|Infinity/);
  expect(directed.arrow).not.toMatch(/NaN|Infinity/);
  expect(Number.isFinite(directed.mid.x) && Number.isFinite(directed.mid.y)).toBe(true);
  expect(edgeShape(point, point, false).arrow).toBeNull();
});
