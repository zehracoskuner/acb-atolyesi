import { describe, expect, it } from 'vitest';
import { describeNotice, noticeDate, noticeDestination, unavailableNotice, type InboxNotice } from '../src/notificationInbox';

const work = { _id: 'work', title: 'Kıyı' };
const chapter = { _id: 'chapter', title: 'Fener' };
const sender = { _id: 'author', kullaniciAdi: 'kıyı_yazarı' };
const notice = (type: string, fields: Partial<InboxNotice> = {}): InboxNotice => ({ _id: 'notice', read: false, createdAt: '2026-12-02T12:00:00Z', text: '', type, ...fields });

describe('mobile notification inbox', () => {
  it('uses the server actor and separates quoted comment text from its work and chapter', () => {
    const comment = notice('comment', { sender, work, chapter, text: 'kıyı_yazarı, "Kıyı · Fener" bölümüne yorum yaptı: "Bu bölüm çok güzel…"' });
    expect(describeNotice(comment)).toMatchObject({ actor: sender.kullaniciAdi, message: 'bölümüne yorum yaptı.', context: 'Kıyı · Fener', preview: 'Bu bölüm çok güzel…', icon: 'chatbubble-outline' });
    expect(noticeDestination(comment)).toEqual({ pathname: '/read/[workId]/[chapterId]', params: { workId: 'work', chapterId: 'chapter', mode: 'start', discussion: 'comments' } });
    expect(noticeDestination(notice('comment', { work }))).toMatchObject({ pathname: '/discussion/[id]', params: { id: 'work', kind: 'work' } });
    expect(describeNotice({ ...comment, text: 'kıyı_yazarı bölümüne yorum yaptı: "Karakter ne zaman yanıt verdi?"' }).message).toBe('bölümüne yorum yaptı.');
  });

  it('selects distinct profile, journal, book, reader, report and review destinations', () => {
    expect(noticeDestination(notice('follow', { sender }))).toBe('/profile/author');
    expect(noticeDestination(notice('log_like', { log: 'log' }))).toMatchObject({ pathname: '/discussion/[id]', params: { id: 'log', kind: 'log' } });
    expect(noticeDestination(notice('like', { work }))).toMatchObject({ pathname: '/work/[id]', params: { id: 'work' } });
    expect(noticeDestination(notice('new_chapter', { work, chapter }))).toMatchObject({ pathname: '/read/[workId]/[chapterId]', params: { chapterId: 'chapter' } });
    expect(noticeDestination(notice('report_update', { report: 'decision' }))).toMatchObject({ pathname: '/reports', params: { id: 'decision' } });
    expect(noticeDestination(notice('chapter_pending', { work, adminReview: true }))).toMatchObject({ pathname: '/admin/[section]', params: { section: 'review' } });
    expect(noticeDestination(notice('chapter_pending', { work, adminReview: false }))).toBeUndefined();
    expect(noticeDestination(notice('chapter_approved', { work }))).toMatchObject({ pathname: '/studio/[id]', params: { id: 'work' } });
  });

  it('opens journal comments and paragraph replies at their content and disables unavailable routes', () => {
    const journal = notice('log_comment', { log: { _id: 'entry' }, sender });
    expect(noticeDestination(journal)).toEqual({ pathname: '/discussion/[id]', params: { id: 'entry', kind: 'log' } });
    expect(noticeDestination({ ...journal, unavailable: true })).toBeUndefined();
    const reply = notice('comment', { work, chapter, passageId: 'passage', inlineCommentId: 'reply', sender });
    expect(noticeDestination(reply)).toEqual({ pathname: '/read/[workId]/[chapterId]', params: {
      workId: 'work', chapterId: 'chapter', mode: 'source', discussion: 'paragraph', passage: 'passage', inlineComment: 'reply',
    } });
    expect(noticeDestination({ ...reply, unavailable: true })).toBeUndefined();
  });

  it('opens workshop announcements, highlights and closure notices at the event', () => {
    const id = 'a'.repeat(24);
    const event = (liveWritingNoticeKind: string) => notice('live_writing_session', { liveWritingEventId:id, liveWritingNoticeKind });
    expect(noticeDestination(event('pilot_announcement'))).toEqual({ pathname:'/workshop/[id]', params:{ id } });
    expect(noticeDestination(event('pilot_highlight'))).toEqual({ pathname:'/workshop/[id]', params:{ id, highlight:'1' } });
    expect(noticeDestination(event('review_time_up'))).toEqual({ pathname:'/admin/[section]', params:{ section:'live-writing-events', event:id } });
    expect(noticeDestination({ ...event('pilot_announcement'), unavailable:true })).toBeUndefined();
  });

  it('hides database identifiers, missing actors and inaccessible previews and uses Turkish dates', () => {
    const rawId = '0123456789abcdef01234567';
    expect(describeNotice(notice('report_update', { text: `Başvuru ${rawId}: Karar yayımlandı.` })).message).toBe('Başvuru dosyasına ilişkin bir karar yayımlandı.');
    const anonymous = describeNotice(notice('new_chapter', { work, chapter }));
    expect(anonymous).toMatchObject({ actor: '', message: 'Yeni bölüm yayımlandı.', context: 'Kıyı · Fener' });
    const stale = notice('comment', { sender, work, chapter, unavailable: true, text: 'Gizli içerik' });
    expect(describeNotice(stale)).toMatchObject({ actor: '', message: unavailableNotice, context: '', preview: '' });
    expect(noticeDestination(stale)).toBeUndefined();
    expect(describeNotice(notice('warning', { text: `Uyarı: ${rawId}` })).message).not.toContain(rawId);
    expect(noticeDate('2026-12-02T12:00:00Z')).toMatch(/^2 Ara(?:lık)?\.? 2026$/);
    expect(noticeDate('invalid date')).toBe('');
  });
});
