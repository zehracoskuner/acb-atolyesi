import type { MemberAnnouncement } from './liveWritingEvents.js';
import { participationActions, participationLabels } from './liveWritingEvents.js';
import { workshopOrganizations } from './liveWritingOrganization.js';

export function workshopTime(startsAt:string,timeZone:string) {
  return new Intl.DateTimeFormat('tr-TR',{dateStyle:'medium',timeStyle:'short',timeZone}).format(new Date(startsAt));
}
export function workshopSubtitle(item:Partial<Pick<MemberAnnouncement,'seriesNumber'|'eventNumber'|'organizationKind'>>) {
  const number = item.seriesNumber ?? item.eventNumber;
  return number && item.organizationKind ? `${String(number).padStart(2, '0')}. ${item.organizationKind === 'contest' ? 'Yarışma' : 'Buluşma'}` :
    item.organizationKind ? workshopOrganizations[item.organizationKind].label : number ? `Etkinlik #${number}` : 'Canlı Yazı Atölyesi';
}
export function workshopConditions(item:MemberAnnouncement) {
  return [item.type === 'scored' ? 'Dört ölçütlü puanlama' : 'Yazılı geri bildirim',
    item.type === 'scored' && item.rankingEnabled !== false ? 'Grup sıralaması' : null,
    item.trophyEnabled || item.criterionAwardsEnabled ? 'Ödüller yönetici onayıyla verilir' : 'Ödülsüz etkinlik'].filter(Boolean).join(' · ');
}

export function workshopApplicationLabel(item:MemberAnnouncement) {
  const member = item.participation;
  if (!member || member.status === 'withdrawn') return null;
  if (item.assignedSession?.status === 'cancelled' || (!item.assignedSession && item.status === 'cancelled')) return 'Oturum iptal edildi';
  if (member.status === 'confirmed') return 'Katılıyorsun';
  if (member.status === 'reserved' || member.status === 'offered') return 'Başvuru alındı';
  if (member.status === 'waitlisted' && !item.approved) return 'Oturum planlaması bekleniyor';
  return participationLabels[member.status];
}

export function canApplyToWorkshop(item:MemberAnnouncement) {
  return item.action === 'join' || item.action === 'join_waitlist';
}

export function workshopFeedAction(item:MemberAnnouncement) {
  if (item.action === 'join' || item.action === 'join_waitlist') return item.automaticFlow && item.action === 'join' ? 'Katıl' : participationActions[item.action];
  const member = item.participation;
  if (!member || member.status === 'withdrawn') return 'Etkinlik ayrıntıları';
  if (member.status === 'confirmed') {
    const status = item.assignedSession?.status ?? item.status;
    if (member.attendance && ['writing','writing_paused','submission'].includes(status)) return 'Yazma oturumunu aç';
    const roomOpen = item.assignedSession && item.assignedSession.id !== item.id ? status === 'gathering' : item.room.open;
    if (roomOpen) return 'Bekleme odasını aç';
  }
  return 'Katılım durumum';
}

export function workshopFeedSchedule(item:MemberAnnouncement) {
  const slot = item.assignedSession ?? item;
  const otherMinutes = Math.max(0, (item.estimatedMinutes ?? 0) - item.writingMinutes - item.reviewMinutes);
  const duration = slot.writingMinutes + slot.reviewMinutes + otherMinutes;
  return `${workshopTime(slot.startsAt,slot.timeZone)} · Yaklaşık ${duration} dk`;
}
