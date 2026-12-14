/** @param {unknown} value */
export function chapterNumber(value) {
  const number = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : value;
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 0 ? number : undefined;
}

/**
 * @template {{ _id: unknown, order?: unknown }} T
 * @param {readonly T[]} chapters
 * @returns {T[]}
 */
export function orderedChapters(chapters) {
  return [...chapters].sort((a, b) => {
    const order = (chapterNumber(a.order) ?? Infinity) - (chapterNumber(b.order) ?? Infinity);
    if (order) return order;
    const aId = String(a._id), bId = String(b._id);
    return aId < bId ? -1 : aId === bId ? 0 : 1;
  });
}
