export const NODE_W = 126; // web kart boyutuyla aynı: iki taraf aynı haritayı görür
export const NODE_H = 56;
export const MIN_SCALE = 0.05;
export const MAX_SCALE = 2.5;
export const READING_SCALE = 1.18;

const BEND = 38;
const ARROW = 12;
const GAP = 4;

export type Pt = { x: number; y: number };
/** Ekran noktası = s * dünya noktası + (tx, ty) */
export type View2D = { s: number; tx: number; ty: number };

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const centerOf = (p: Pt): Pt => ({ x: p.x + NODE_W / 2, y: p.y + NODE_H / 2 });
export const screenPoint = (p: Pt, v: View2D): Pt => ({ x: p.x * v.s + v.tx, y: p.y * v.s + v.ty });
export const draggedPosition = (origin: Pt, delta: Pt, scale: number): Pt =>
  ({ x: origin.x + delta.x / scale, y: origin.y + delta.y / scale });

/** Web ile aynı varsayılan ızgara: konumu olmayan karakterler için. */
export function defaultPosition(index: number): Pt {
  return { x: 96 + (index % 5) * 156, y: 96 + Math.floor(index / 5) * 120 };
}

/** Keep saved coordinates. Only old, unpositioned records shared the same default. */
export function layoutPositions(characters: readonly { _id: string; x?: number; y?: number; positionMode?: string }[]): Record<string, Pt> {
  const legacy = ({ x, y, positionMode }: (typeof characters)[number]) =>
    positionMode == null && x === 240 && y === 200;
  const occupied = new Set(characters.filter(character => !legacy(character)).map(({ x, y }) => `${x},${y}`));
  let index = 0;
  return Object.fromEntries(characters.map(character => {
    const { _id, x, y } = character;
    if (x !== undefined && Number.isFinite(x) && y !== undefined && Number.isFinite(y) &&
        (!legacy(character) || !occupied.has(`${x},${y}`))) {
      occupied.add(`${x},${y}`);
      return [_id, { x, y }];
    }
    if (!legacy(character)) {
      const fallback = defaultPosition(index++);
      const point = {
        x: x !== undefined && Number.isFinite(x) ? x : fallback.x,
        y: y !== undefined && Number.isFinite(y) ? y : fallback.y,
      };
      occupied.add(`${point.x},${point.y}`);
      return [_id, point];
    }
    let point: Pt;
    do {
      point = defaultPosition(index++);
    } while (occupied.has(`${point.x},${point.y}`));
    occupied.add(`${point.x},${point.y}`);
    return [_id, point];
  }));
}

const rotate = (v: Pt, angle: number): Pt => ({
  x: v.x * Math.cos(angle) - v.y * Math.sin(angle),
  y: v.x * Math.sin(angle) + v.y * Math.cos(angle),
});

/**
 * İki kart arasındaki eğri.
 * - Eğrilik yönü from→to yönüne bağlı: A→B ve B→A zıt taraflara kıvrılır, üst üste binmez.
 * - `mid` eğrinin gerçek orta noktasıdır (pin tam ip üzerinde durur).
 * - Yönlü bağda ok ucu hedef kartın kenarında biter.
 */
export function edgeShape(fromPos: Pt, toPos: Pt, directed: boolean) {
  const a = centerOf(fromPos);
  const b = centerOf(toPos);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (!len) {
    const start = { x: a.x + NODE_W / 2, y: a.y };
    const end = { x: a.x, y: a.y - NODE_H / 2 - GAP };
    const ctrl = { x: start.x + BEND, y: end.y - BEND };
    return {
      d: `M ${start.x} ${start.y} Q ${ctrl.x} ${ctrl.y} ${end.x} ${end.y}`,
      mid: { x: 0.25 * start.x + 0.5 * ctrl.x + 0.25 * end.x, y: 0.25 * start.y + 0.5 * ctrl.y + 0.25 * end.y },
      arrow: directed ? `M ${end.x} ${end.y} l 9 -10 l 4 9 Z` : null,
    };
  }
  const ctrl: Pt = { x: (a.x + b.x) / 2 - (dy / len) * BEND, y: (a.y + b.y) / 2 + (dx / len) * BEND };

  let end = b;
  let arrow: string | null = null;

  if (directed) {
    const back = { x: ctrl.x - b.x, y: ctrl.y - b.y };
    const backLen = Math.hypot(back.x, back.y) || 1;
    const u = { x: back.x / backLen, y: back.y / backLen };
    const reach = Math.min((NODE_W / 2 + GAP) / Math.abs(u.x), (NODE_H / 2 + GAP) / Math.abs(u.y));
    end = { x: b.x + u.x * reach, y: b.y + u.y * reach };

    const w1 = rotate(u, 0.5);
    const w2 = rotate(u, -0.5);
    arrow =
      `M ${end.x} ${end.y} ` +
      `L ${end.x + w1.x * ARROW} ${end.y + w1.y * ARROW} ` +
      `L ${end.x + w2.x * ARROW} ${end.y + w2.y * ARROW} Z`;
  }

  return {
    d: `M ${a.x} ${a.y} Q ${ctrl.x} ${ctrl.y} ${end.x} ${end.y}`,
    mid: { x: 0.25 * a.x + 0.5 * ctrl.x + 0.25 * end.x, y: 0.25 * a.y + 0.5 * ctrl.y + 0.25 * end.y },
    arrow,
  };
}

export const strokeFor = (strength = 3) => 1.2 + strength * 0.6;

export function fitView(points: Pt[], vw: number, vh: number, topInset: number, bottomInset: number): View2D {
  if (!points.length || !vw || !vh) return { s: 1, tx: 0, ty: 0 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const bw = Math.max(...xs) + NODE_W - minX;
  const bh = Math.max(...ys) + NODE_H - minY;
  const availH = Math.max(1, vh - topInset - bottomInset);
  const s = clamp(Math.min((vw - 48) / bw, (availH - 24) / bh), MIN_SCALE, 1.1);
  const cx = minX + bw / 2;
  const cy = minY + bh / 2;
  return { s, tx: vw / 2 - s * cx, ty: topInset + availH / 2 - s * cy };
}

export function mapViewportCenter(w: number, h: number, top: number, bottom: number): Pt {
  return { x: w / 2, y: Math.min(h / 2 + top / 2, top + Math.max(0, h - top - bottom) / 2) };
}

export function cameraAt(world: Pt, center: Pt, s: number): View2D {
  return { s, tx: center.x - s * world.x, ty: center.y - s * world.y };
}

export function initialMapView(points: Pt[], width: number, height: number, top: number, bottom: number, preferred?: Pt): View2D {
  const fitted = fitView(points, width, height, top, bottom);
  const center = mapViewportCenter(width, height, top, bottom);
  const world = { x: (center.x - fitted.tx) / fitted.s, y: (center.y - fitted.ty) / fitted.s };
  const closest = points.map(centerOf).reduce<Pt | undefined>((nearest, next) => {
    const distance = (point: Pt) => Math.hypot(point.x - world.x, point.y - world.y);
    return !nearest || distance(next) < distance(nearest) ? next : nearest;
  }, undefined);
  if (!closest) return fitted;
  if (!preferred && fitted.s >= 1) return fitted;
  return cameraAt(preferred ? centerOf(preferred) : closest, center, READING_SCALE);
}

/** Odak noktasının altındaki dünya noktası sabit kalacak şekilde yakınlaştır. */
export function zoomAbout(v: View2D, focal: Pt, factor: number): View2D {
  return pinchView(v, focal, focal, factor);
}

export function pinchView(v: View2D, start: Pt, focus: Pt, factor: number): View2D {
  const world = { x: (start.x - v.tx) / v.s, y: (start.y - v.ty) / v.s };
  return cameraAt(world, focus, clamp(v.s * factor, MIN_SCALE, MAX_SCALE));
}
