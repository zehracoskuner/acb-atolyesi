import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, message } from './api';
import type { ChapterEndComments, ReaderCommentText } from './readerModel';
import type { Comment } from './types';

const empty: ChapterEndComments = { items: [], loading: true, more: false };
function commentText(item: Comment): ReaderCommentText {
  return { id: item._id, author: item.author?.kullaniciAdi || 'Okur',
    content: item.isDeleted ? 'Bu yorum kaldırıldı.' : item.content ?? '', replies: item.replies?.map(commentText) };
}

export function useChapterEndComments(chapterId?: string) {
  const [state, setState] = useState<ChapterEndComments>(empty);
  const read = useRef({ visible: false, generation: 0, pending: false, page: 0, failedPage: 0, pages: 0 });
  useEffect(() => {
    setState(empty);
    read.current = { visible: false, generation: read.current.generation + 1, pending: false, page: 0, failedPage: 0, pages: 0 };
    return () => { read.current.generation++; };
  }, [chapterId]);

  const fetchPage = useCallback(async (page: number, refresh = false) => {
    const current = read.current;
    if (!chapterId || (current.pending && !refresh)) return;
    const generation = ++current.generation;
    current.pending = true;
    setState(previous => ({ ...previous, loading: true, error: undefined }));
    try {
      const result = await api<{ items: Comment[]; pages: number }>(`/comments/chapter/${chapterId}?limit=20&page=${page}`);
      if (read.current.generation !== generation) return;
      current.page = page; current.pages = result.pages ?? 0; current.failedPage = 0;
      const items = result.items.map(commentText);
      setState(previous => ({ loading: false, more: page < current.pages,
        items: page === 1 ? items : [...new Map([...previous.items, ...items].map(item => [item.id, item])).values()] }));
    } catch (error) {
      if (read.current.generation !== generation) return;
      current.failedPage = page;
      setState(previous => ({ ...previous, loading: false, error: message(error) }));
    } finally { if (read.current.generation === generation) current.pending = false; }
  }, [chapterId]);

  const show = useCallback(() => {
    if (read.current.visible) return;
    read.current.visible = true;
    void fetchPage(1);
  }, [fetchPage]);
  const more = useCallback(() => {
    const { page, pages, failedPage } = read.current;
    if (failedPage || page < pages) void fetchPage(failedPage || page + 1);
  }, [fetchPage]);
  const refresh = useCallback(() => { if (read.current.visible) void fetchPage(1, true); }, [fetchPage]);
  return useMemo(() => ({ state, show, more, refresh }), [state, show, more, refresh]);
}
