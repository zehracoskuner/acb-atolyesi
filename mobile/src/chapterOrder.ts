import { chapterNumber, orderedChapters } from '../../shared/chapterOrder.js';
export { chapterNumber, orderedChapters };
type OrderedChapter = { _id: string; order?: number };

export function lastStudioChapter<T extends OrderedChapter>(ordered: readonly T[]) {
  // The list already follows narrative order. Unnumbered legacy records
  // should only be used when the work has no numbered chapters.
  for (let index = ordered.length - 1; index >= 0; index--) {
    const chapter = ordered[index];
    if (chapter && chapterNumber(chapter.order) !== undefined) return chapter;
  }
  return ordered.at(-1);
}

export function chapterOrderIssues(chapters: readonly OrderedChapter[]) {
  const numbers = orderedChapters(chapters).flatMap(chapter => chapterNumber(chapter.order) ?? []);
  const gaps: string[] = [];
  const duplicates = new Set<number>();
  let previous = numbers[0] === 0 ? -1 : 0;
  for (const number of numbers) {
    if (number === previous) duplicates.add(number);
    else if (number > previous + 1) gaps.push(number === previous + 2 ? String(previous + 1) : `${previous + 1}–${number - 1}`);
    previous = number;
  }
  return { gaps, duplicates: [...duplicates], unnumbered: numbers.length < chapters.length };
}
