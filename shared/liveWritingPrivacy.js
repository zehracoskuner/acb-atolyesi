import { liveWritingEventPath, liveWritingPath } from './liveWritingEvents.js';

export const liveWritingVisibility = ['anonymous', 'username'];
export const liveWritingShowcaseModes = ['private', 'anonymous', 'username'];
export const liveWritingDefaultVisibility = { text: 'anonymous', feedback: 'anonymous' };
export const liveWritingPrivacyNotice = 'Adil bir değerlendirme için etkinlik sırasında herkes anonimdir. Tercihlerin sonuçlar açıklandığında uygulanır. Etkinlik kayıtları yetkili yönetici tarafından incelenebilir.';
export const liveWritingVisibilityQuestions = {
  text: 'Metnin nasıl paylaşılsın?',
  feedback: 'Geri bildirimlerin nasıl görünsün?',
};
export const liveWritingVisibilityLabels = { anonymous: 'Anonim olarak', username: 'Kullanıcı adımla' };
export const liveWritingShowcaseQuestion = 'Metnin etkinlik seçkisinde de yer alsın mı?';
export const liveWritingShowcaseLabels = {
  private: 'Hayır, bana özel kalsın.', anonymous: 'Evet, anonim olarak.', username: 'Evet, kullanıcı adımla.',
};
export const liveWritingLeaderboardNotice = Object.freeze({
  version: 1,
  label: 'Dereceye girersem metnimin lider tablosunda yayımlanmasını kabul ediyorum.',
  detail: 'Onay verirsen özgün metnin, etkinlik ve egzersiz bilgisi, değerlendirme grubun, derecen, genel ve ölçüt puanların ve değerlendirme sayın yayımlanabilir. Yazar adı için etkinlikteki anonimlik tercihin geçerlidir.',
});
export const liveWritingReviewActions = {
  submission: { action: 'open', label: 'Değerlendirmeyi aç' },
  reviewing: { action: 'finalize', label: 'Değerlendirmeyi tamamla' },
  review_paused: { action: 'finalize', label: 'Değerlendirmeyi tamamla' },
  review_complete: { action: 'publish', label: 'Sonuçları yayımla' },
  results_review: { action: 'publish', label: 'Sonuçları yayımla' },
};

export function liveWritingPrivacyApi(request) {
  return {
    archive: page => request(`${liveWritingPath}/archive?page=${page ?? 1}`, 'GET'),
    event: eventId => {
      const path = liveWritingEventPath(eventId);
      return {
        setVisibility: visibility => request(`${path}/visibility`, 'PATCH', visibility),
        assignments: () => request(`${path}/reviews`, 'GET'),
        review: (assignment, data) => request(`${path}/reviews/${encodeURIComponent(assignment)}`, 'PUT', data),
        results: () => request(`${path}/results`, 'GET'),
        leaderboard: () => request(`${path}/leaderboard`, 'GET'),
        setLeaderboardConsent: allowed => request(`${path}/leaderboard-consent`, 'PATCH', { allowed }),
        achievements: () => request(`${path}/achievements`, 'GET'),
        setAchievement: (id, preferences) => request(`${path}/achievements/${encodeURIComponent(id)}`, 'PATCH', preferences),
        archive: () => request(`${path}/archive`, 'GET'),
        sharePreview: data => request(`${path}/archive/share-preview`, 'POST', data),
        copyToNote: () => request(`${path}/archive/note`, 'POST'),
        showcase: page => request(`${path}/showcase?page=${page ?? 1}`, 'GET'),
        setShowcase: mode => request(`${path}/showcase`, 'PUT', { mode }),
      };
    },
  };
}
