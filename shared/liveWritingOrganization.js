export const workshopOrganizations = Object.freeze({
  meetup: { label: 'Yazarlık buluşması', name: 'Birlikte Yazıyoruz' },
  contest: { label: 'Yazı yarışması', name: 'Kalem Ustaları' },
});

export const contestCommunityNotice = Object.freeze({ version:1,
  label:'Ön elemeyi geçen metnimin ikinci turda ACB Atölyesi üyelerine anonim olarak gösterilmesine izin veriyorum.',
  detail:'Topluluk değerlendirmesi yarışma koşullarına göre en az yedi gün sürer. İzni geri çekersen yeni okurlar metnine erişemez. Daha önce verilmiş geçerli değerlendirmeler kayıtlı kalır.' });

export const workshopBetaNotice = 'Bu buluşma beta döneminin bir parçası. Birlikte yazıp deneyimden öğreniyoruz. Metnin ve kişisel değerlendirmen arşivinde kalır.';
export const defaultWorkshopWelcome = `Merhaba, hepiniz etkinliğe hoş geldiniz!

Başlamadan önce hatırlatmak isterim ki bu etkinliğin amacı birlikte gelişmek ve kalemimizde kendi sesimizi bulmak; yapay zekânın değil. :)

Başarılarınızın ve değerlendirmelerinizin sahici olması, bir diğer deyişle size gerçekten fayda sağlayabilmesi için puan manipülasyonundan ve yapay zekâya metin yazdırmaktan kaçınmanızı rica ediyorum.

Topluluğumuza güveniyoruz. Bu nedenle yazma deneyiminizi kısıtlayacak teknik engeller dahi getirmedik.

Lütfen değerlendirmelerinizde dürüst, saygılı ve yapıcı olun. Unutmayın, burada birbirimizin değil, birbirimizin yazdığı metinlerin değerlendiricisiyiz.

Hepinize bol ilhamlı yazılar ve keyifli vakitler diliyorum.`;
export const workshopPilotRules = 'Hazır metin kullanmak, intihal yapmak, yapay zekâya metin yazdırmak ve puanları manipüle etmek yasaktır.';
export const meetupPilotDefaults = Object.freeze({ totalCapacity: 15, recommendedMinimumParticipants: 8, reviewMinutes: 25, targetReviews: 5 });
export const workshopAnnouncementPreference = '000000000000000000000001';
export const workshopCanEndForTechnical = status => ['announced','registration_open','approval_pending','approved','gathering','writing','writing_paused',
  'submission','reviewing','review_paused','review_complete','results_review','postponed'].includes(status);
export const meetupBetaQuestions = Object.freeze({
  writingTime: 'Yazma süresi yeterli miydi?',
  reviewTime: 'Değerlendirme süresi yeterli miydi?',
  workload: 'Atanan metin sayısı yorucu muydu?',
  feedback: 'Aldığın geri bildirimler faydalı mıydı?',
  editor: 'Yazma ekranını rahat kullanabildin mi?',
  return: 'Tekrar katılmak ister misin?',
});
export const meetupBetaChoices = Object.freeze({ yes: 'Evet', partly: 'Kısmen', no: 'Hayır' });
export const workshopPublicationNotice = Object.freeze({
  version: 2,
  label: 'Metnimin ACB Atölyesi’nde yayımlanmasına izin veriyorum.',
  detail: 'Bu izin başvuru için gerekli. Yönetim resmî yayımı onaylarsa özgün metnin, seçtiğin anonimlik tercihiyle etkinlik yayımında yer alabilir. İzni daha sonra geri çekebilirsin.',
});
export const constructiveReviewNotice = Object.freeze({
  version: 1,
  label: 'Değerlendirmelerimde dürüst, saygılı ve yapıcı olacağımı; eleştirilerimi yazarı incitmek için değil, gelişimine katkı sağlamak için yapacağımı kabul ediyorum.',
  reminder: 'Yazarı değil, okuduğun metni değerlendir.',
});
export const workshopFeedbackFields = Object.freeze({
  liked: 'Metinde hoşuna giden neydi?',
  improve: 'Metni ne daha güçlü kılabilirdi?',
});

export function workshopTitle(event) {
  const number = event.seriesNumber ?? event.eventNumber;
  if (!number) return event.name;
  return `${event.name} #${String(number).padStart(2, '0')}${event.parentEvent ? ` · Oturum ${event.sessionNumber}` : ''}`;
}
