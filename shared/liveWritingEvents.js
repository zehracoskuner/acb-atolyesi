export const eventTypes = {
  scored: 'Puanlamalı canlı yazı etkinliği',
  unscored: 'Puanlamasız canlı yazı etkinliği',
};

export const eventStatusLabels = {
  draft: 'Taslak', announced: 'Duyuruldu', registration_open: 'Katılım istekleri toplanıyor',
  approval_pending: 'Yönetici onayı bekleniyor', approved: 'Onaylandı', gathering: 'Katılımcılar toplanıyor',
  writing: 'Yazma başladı', writing_paused: 'Yazma duraklatıldı', submission: 'Teslim aşaması',
  reviewing: 'Değerlendirme başladı', review_paused: 'Değerlendirme duraklatıldı',
  review_complete: 'Değerlendirme tamamlandı', results_review: 'Sonuçlar yönetici incelemesinde',
  results_published: 'Sonuçlar açıklandı', completed: 'Tamamlandı', postponed: 'Ertelendi', cancelled: 'İptal edildi',
};

export const eventBuckets = {
  drafts: { label: 'Taslak etkinlikler', statuses: ['draft'] },
  planned: { label: 'Planlanan etkinlikler', statuses: ['announced', 'registration_open', 'approval_pending', 'approved'] },
  active: { label: 'Aktif etkinlikler', statuses: ['gathering', 'writing', 'writing_paused', 'submission', 'reviewing', 'review_paused', 'review_complete', 'results_review', 'results_published'] },
  completed: { label: 'Biten etkinlikler', statuses: ['completed'] },
  postponed: { label: 'Ertelenen etkinlikler', statuses: ['postponed'] },
  cancelled: { label: 'İptal edilenler', statuses: ['cancelled'] },
  closed: { label: 'Ertelenen ve iptal edilenler', statuses: ['postponed', 'cancelled'] },
};

export const liveWritingPath = '/live-writing-events';
const closedWorkshops = new Set(['cancelled', 'review_complete', 'results_review', 'results_published', 'completed']);
export const workshopHasClosed = status => closedWorkshops.has(status);
export const isWorkshopFeedAnnouncement = item =>
  !workshopHasClosed(item.status) && item.assignedSession?.status !== 'cancelled';

export const participationLabels = {
  reserved: 'Kontenjanda', waitlisted: 'Yedek listede', offered: 'Yer teklif edildi',
  confirmed: 'Kesin katılım onaylandı', expired: 'Onay süresi doldu', withdrawn: 'Geri çekildi',
};

export const participationActions = {
  join: 'Katılmak istiyorum', join_waitlist: 'Yedek listeye katıl',
  confirm: 'Katılımı onayla', accept_offer: 'Yer teklifini kabul et',
};

export const participationCommands = ['join', 'withdraw', 'confirm', 'check-in', 'decline-session'];
export const liveWritingEventPath = id => `${liveWritingPath}/${encodeURIComponent(id)}`;

export const participationStatLabels = {
  totalApplications: 'Toplam başvuru', activeApplications: 'Aktif başvuru', capacity: 'Etkinlik kontenjanı',
  reserved: 'Ayrılan yer', offered: 'Açık yer teklifi', confirmed: 'Kesin katılım', waitlisted: 'Yedek liste',
  withdrawn: 'Vazgeçenler', expired: 'Onay süresi dolanlar', attendance: 'Yoklama yapanlar',
  notCheckedIn: 'Henüz gelmeyenler', noShow: 'Gelmedi',
};

export const participationAdminActions = {
  announce: 'Duyur', approve: 'Etkinliği kesinleştir', postpone: 'Ertele', cancel: 'Etkinliği iptal et',
  capacity: 'Kontenjanı değiştir', admit_waitlist: 'Yedek listeden sırayla kabul et',
  registration_deadline: 'Son başvuruyu değiştir', close_registration: 'Başvuruyu kapat',
  confirmation: 'Doğrulama ve teklif süreleri', prepare_invitations: 'Öncelikli davetleri hazırla',
};

export function liveWritingParticipationApi(request) {
  const item = id => liveWritingEventPath(id);
  return {
    pinned: (includeAnnouncements = false) => request(`${liveWritingPath}/pinned${includeAnnouncements ? '?announcements=1' : ''}`, 'GET'),
    list: (page = 1) => request(`${liveWritingPath}?page=${page}`, 'GET'),
    read: id => request(item(id), 'GET'),
    participation: id => request(`${item(id)}/participation`, 'GET'),
    command: (id, action, body) => request(`${item(id)}/participation/${action}`, 'POST', body),
    requestSession: (id, target) => request(`${item(id)}/session-request`, 'POST', { target }),
    consent: (id, allowed, publicationNoticeVersion) => request(`${item(id)}/leaderboard-consent`,'PATCH',
      { allowed, ...(publicationNoticeVersion !== undefined && { publicationNoticeVersion }) }),
  };
}

export function balancedLiveWritingGroups(count, capacity = 15) {
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(capacity) || capacity < 2) {
    throw new RangeError('Geçersiz grup kapasitesi veya katılımcı sayısı.');
  }
  const groups = Math.ceil(count / capacity);
  if (!groups) return [];
  const base = Math.floor(count / groups);
  return Array.from({ length: groups }, (_, index) => base + Number(index < count % groups));
}

export const liveWritingNotificationTypes = [
  'announced', 'interest_received', 'event_approved', 'confirmation_open', 'seat_offered',
  'reminder_24h', 'reminder_1h', 'reminder_10m', 'room_open', 'postponed', 'cancelled', 'priority_invitation', 'rescheduled',
];

export function liveWritingNotificationKey({ eventId, scheduleVersion, type, subject = 'event', occurrence = '1' }) {
  return ['live-writing', eventId, scheduleVersion, type, subject, occurrence].join(':');
}
