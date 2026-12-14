export type BookmarkColor = 'honey' | 'blush' | 'sage' | 'lavender' | 'blue' | 'peach' | 'paper';
export const bookmarkColors: Record<BookmarkColor, { name: string; paper: string; ink: string }>;
export const defaultBookmarkColor: BookmarkColor;
