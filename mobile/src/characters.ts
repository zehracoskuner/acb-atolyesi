import { api } from './api';
import type { Character } from './types';
import { legacyRelationshipName, RELATION_TYPES, relationshipTypeIdentity } from '../../shared/relationshipTypes.js';
export type CharacterFields = { name: string; role: string; color: string; notes: string };
export type CharacterRelation = { _id: string; from: string; to: string; type: string; typeName?: string; label?: string; directed?: boolean; strength?: number };
export const relationshipTypes: Record<string, string> = Object.fromEntries(RELATION_TYPES.map(({ key, label }) => [key, label]));
export function characterFields(c?: Character): CharacterFields { return { name: c?.name || '', role: c?.role || '', color: c?.color || '', notes: c?.notes || '' }; }
export function characterPatch(before: CharacterFields, after: CharacterFields) {
  const patch: Partial<CharacterFields> = {};
  for (const key of ['name', 'role', 'color', 'notes'] as const) if (before[key] !== after[key]) patch[key] = key === 'notes' ? after[key] : after[key].trim();
  return patch;
}
export async function saveCharacter(workId: string, draft: CharacterFields, original?: Character) {
  if (!workId || !draft.name.trim()) throw new Error('Karakter adı zorunlu.');
  const fields = original ? characterPatch(characterFields(original), draft) : Object.fromEntries(Object.entries(draft).filter(([, value]) => value.trim()).map(([key, value]) => [key, key === 'notes' ? value : value.trim()]));
  return api<{ item: Character }>(original ? `/characters/${encodeURIComponent(original._id)}` : '/characters', original ? 'PATCH' : 'POST', { workId, ...fields });
}
export function relationPerspective(r: CharacterRelation, id: string) { return { otherId: r.from === id ? r.to : r.from, direction: r.directed === false ? 'Karşılıklı' : r.from === id ? 'Giden ilişki' : 'Gelen ilişki' }; }
export function relationshipBody(workId: string, source: string, target: string, type: string, direction: string, strength: number, label: string) {
  if (!workId || !source || !target || source === target || !type.trim() || strength < 1 || strength > 5 || !Number.isInteger(strength)) throw new Error('İlişki alanlarını kontrol et.');
  return { workId, from: direction === 'incoming' ? target : source, to: direction === 'incoming' ? source : target, type: type.trim(), directed: direction !== 'mutual', strength, label: label.trim() };
}

export type MapCharacter = Character & { x?: number; y?: number; positionMode?: 'manual' | 'auto' };
export const characterColorPresets = ['#7dd3fc', '#c780a7', '#d6a36d', '#b2a1cf', '#e39b9b'];

export function characterDisplayColor(color: string | undefined, fallback: string) {
  // Keep older palette selections compatible without modifying stored character data.
  if (color?.toLowerCase() === '#86b89e') return '#c780a7';
  return color && /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(color) ? color : fallback;
}

const relationStyles: Record<string, { emoji: string; color: string }> = {
  family: { emoji: '◈', color: '#a78bfa' },
  friendship: { emoji: '◇', color: '#60a5fa' },
  enemy: { emoji: '×', color: '#fb923c' },
  love: { emoji: '❤️', color: '#fb7185' },
  conflict: { emoji: '⚡', color: '#f97316' },
  manip: { emoji: '🧠', color: '#a78bfa' },
  protect: { emoji: '🛡️', color: '#edb494' },
  trauma: { emoji: '💔', color: '#60a5fa' },
  alliance: { emoji: '🤝', color: '#facc15' },
  secret: { emoji: '🤫', color: '#e879f9' },
  rivalry: { emoji: '🗡️', color: '#fb923c' },
  unknown: { emoji: '❓', color: '#94a3b8' },
};

function readableType(value: string) {
  const text = value.trim();
  if (!/^custom_/i.test(text)) return text;
  const name = legacyRelationshipName(text) ?? text
    .replace(/^custom_/i, '')
    .replace(/_(?=[a-z\d]*\d)[a-z\d]+$/i, '')
    .replaceAll('_', ' ');
  return /\p{L}/u.test(name) ? name : '';
}

export function relationMeta(type: string, typeName?: string) {
  const name = (typeName ? readableType(typeName) : '') || readableType(type);
  const key = relationshipTypeIdentity(name);
  const known = Object.hasOwn(relationshipTypes, key) ? relationshipTypes[key] : undefined;
  const label = known ?? (name ? name.charAt(0).toLocaleUpperCase('tr') + name.slice(1) : 'Özel bağ');
  const style = Object.hasOwn(relationStyles, key) ? relationStyles[key]! : { emoji: '◇', color: '#94a3b8' };
  return { ...style, label, key: key || type };
}

export function saveCharacterPosition(workId: string, id: string, x: number, y: number) {
  return api<{ item: MapCharacter }>('/characters/' + encodeURIComponent(id) + '/position', 'PATCH', { workId, x, y });
}

export function deleteCharacterRelation(workId: string, id: string) {
  return api('/relationships/' + encodeURIComponent(id) + '?workId=' + encodeURIComponent(workId), 'DELETE');
}
