import type { ExerciseGuidance, ExerciseBrief } from './writingExercises';

type OriginalGuidance = ExerciseGuidance & { revision?: Partial<ExerciseBrief> };

export const originalExerciseGuidance = {
  'room': {
    skills: ['sezdirme', 'betimleme'],
    gain: 'Birini, odasında bıraktığı izlerden tanıt.',
    hint: 'Odanın sahibine bir alışkanlık ver. Her sabah aynı sandalyeye oturmak bile bir yüzeyde iz bırakabilir. Eksik eşyanın yokluğunun fark edilmesi için odanın ne amaçla kullanıldığı belli olsun.',
    examples: [
      'Çocukluğundan beri yatak odasında yer değiştirmeyen tek köşeyi düşün.',
      'Denizden yıllardır uzak duran birinin odasında neler birikmiş olabilir?',
      'Geceleri çalışan bir gökbilimcinin odasında gündüzle ilişkisini ele veren izleri ara.',
    ],
  },
  'sound-interval': {
    skills: ['duyular', 'atmosfer'],
    gain: 'Bir sesin yokluğuyla mekânın havasını değiştir.',
    hint: 'Kesilen sesi uzun uzun tarif etmene gerek yok. Durduğunda öne çıkan yakındaki bir sesle uzaktan gelen bir sesi dinle. Birinin hep orada olup fark edilmemiş olması iyi bir başlangıç olabilir.',
    examples: [
      'Gece vardiyasında soğutucu durunca dışarıdaki kuşların duyulması.',
      'Bir uzay aracındaki uğultu kesildiğinde yolcunun kendi nefesini fark etmesi.',
      'Evde bir yas günü, duvar saati susunca komşu odadaki alışıldık seslerin birden duyulur hâle gelmesi.',
    ],
    revision: {
      prompt: 'Bir karakter alıştığı bir sesin aniden kesildiğini fark etsin. Ardından duyduğu sesler, bulunduğu yere ilişkin ilk izlenimini değiştirsin.',
      constraints: 'Görüntüye yaslanmadan sesin kesilmesinden önceki ve sonraki işitme deneyimini karşılaştır. Sesin kaynağını açıklayıp açıklamamak sana kalmış.',
    },
  },
  'station-tide': {
    skills: ['bakis-acisi', 'betimleme'],
    gain: 'Aynı mekânın bir beklenti değişince nasıl farklı göründüğünü yaz.',
    hint: 'İlk bakışta sıradan duran bir özelliği ikinci bakışta öne çıkar. Aynı sandalye, birinin gelmesini beklerken ve artık gelmeyeceğini öğrenince aynı işe yaramayabilir.',
    examples: [
      'Bir istasyonun bekleme salonunda beklenen kişinin yerine bir başkasını görmek.',
      'Yaşanmaz sanılan bir gezegende ilk canlılık belirtisinin görüldüğü gözlem odası.',
      'Uzun yıllar sonra aile sofrasında boş kalacağı sanılan bir yere servis açılması.',
    ],
    revision: {
      title: 'Değişen algı',
      prompt: 'Bir mekânı, karakterin beklentisini değiştiren bir olaydan hemen önce ve sonra betimle.',
      constraints: 'İki paragrafta da aynı iki nesne yer alsın. Duyguların adını vermeden karakterin nesnelerde neleri fark ettiğini değiştir.',
    },
  },
  'cold-crossing': {
    skills: ['duyular', 'betimleme'],
    gain: 'Soğuğu hareketin içinden duyur.',
    hint: 'Normalde kolayca yapılan bir hareketi dene. Parmaklar bir düğmeyi kapatmakta zorlandığında ya da kumaş katlanmadığında, sıcaklığı söylemeden ne değiştiğini yazabilirsin.',
    examples: [
      'Bir balıkçının buz tutmuş ipi çözmeye çalışması.',
      'Bir kış göçünü hatırlarken babasının eldivenlerini anımsayan birinin günlüğü.',
      'Uzak bir ayda ısınma aygıtını el yordamıyla kuran bir gezgin.',
    ],
    revision: {
      title: 'Soğuğun izi',
      prompt: 'Bir karakterin soğukta bedensel çaba gerektiren bir işi yapışını yaz. Soğuğu, bedeninin ve kullandığı eşyaların harekete verdiği tepkilerden duyur.',
      constraints: 'Okurun soğuğu karakterin yaptığı işten anlamasını sağla. Hava durumunu özetleyen bir cümle yerine bedenindeki veya eşyasındaki bir değişimi kullan.',
    },
  },
  'empty-factory': {
    skills: ['sezdirme', 'betimleme'],
    gain: 'Bir mekânın geçmişini, yerinde kalmış izlerle sezdir.',
    hint: 'Gözün önce büyük kalıntılara gidebilir. Bir eşiğin sadece bir tarafının aşınması ya da duvardaki solmamış bir dikdörtgen gibi daha küçük bir ize yaklaş. Aynı kullanımın nerede ikinci bir iz bıraktığını ara.',
    examples: [
      'Kapalı bir imalathanede iş bölümünün tezgâhların yerinden anlaşılması.',
      'Suyu çekilmiş bir gölde ortaya çıkan taş basamakların ne için kullanıldığını düşünmek.',
      'Terk edilmiş bir ay üssünde en çok gidilen odanın ayak izlerinden anlaşılması.',
    ],
    revision: {
      title: 'Mekânın hafızası',
      prompt: 'Bir mekânın geçmişini, orada kalan izler aracılığıyla hissettir. Karakterin mekânda izlediği yol, bir zamanlar orada ne yapıldığını düşündürsün.',
      constraints: 'Geçmişe dönüş yapma. En az iki fiziksel izi aynı eski alışkanlığa veya kullanım biçimine bağla.',
    },
  },
  'scent-arrival': {
    skills: ['duyular', 'gerilim'],
    gain: 'Kokuyu mekânda yön bulmanın bir parçası yap.',
    hint: 'Kokuyu bir kez tanıyıp geçme. Hava akımı, açık bir pencere veya bir merdiven onu beklenmedik bir yere taşıyabilir. Karakterin izlediği yolu yazmak mekânı da anlatsın.',
    examples: [
      'Kapalı bir pazarda açılmak üzere olan yeni bir tezgâhın kokusu.',
      'Sabah yürüyüşünde çam kokusundan önce duyulan uzak bir duman.',
      'Yağmurun ulaşmadığı bir yeraltı kentinde ıslak toprak kokusunun belirmesi.',
    ],
    revision: {
      prompt: 'Bir karakter, bulunduğu yerde yaklaşan bir değişikliği önce kokusundan fark etsin. Kokuyu takip edişi mekânın düzenini de ortaya çıkarsın.',
      constraints: 'Kokunun karakteri nereye yönelttiğini göster. Kaynağı açıklamak yerine kokunun nerede güçlendiğini ya da kaybolduğunu izleyebilirsin.',
    },
  },
  'dialogue': {
    skills: ['alt-metin', 'diyalog'],
    gain: 'Gündelik bir konuşmanın altında başka bir konuyu duyur.',
    hint: 'Görünürde konuşulan işle iki kişinin gerçekten beklediği cevabı ayrı düşün. Fazla özenle seçilmiş bir sözcük ya da cevapsız bırakılan basit bir öneri aralarındaki asıl meseleyi sezdirir.',
    examples: [
      'Bir gezegen yolculuğuna çıkmadan önce bitkileri kime bırakacaklarını konuşan iki arkadaş.',
      'Eski bir tartışmanın ardından hayatlarında ilk kez artan yemeği paylaştıran iki kardeş.',
      'Birlikte yaşlanmayı konuşamayan iki kişinin değişme vakti gelen bir ampul üzerine tartışması.',
    ],
  },
  'key-negotiation': {
    skills: ['catisma', 'diyalog'],
    gain: 'Bir bilginin pazarlıkta kimin sözünü ağırlıklı kıldığını yaz.',
    hint: 'Konuşma başlamadan iki kişinin de kalkıp gitmesi hâlinde neyi kaybedeceğini düşün. Yeni bilgi bu kaybı bir taraf için küçültürse, kimin rica ettiği ya da kimin bekleyebildiği değişebilir.',
    examples: [
      'Aynı binaya ayrı nedenlerle girmek isteyen iki eski kiracı ve tek anahtar.',
      'Bir krallığın elçileri arasında yapılan su paylaşımında mevsimin değiştiği haberi.',
      'Bir birlikte yaşama kararında iki dosttan birinin kullanabileceği başka bir odanın olduğunu öğrenmesi.',
    ],
    revision: {
      title: 'Değişen güç dengesi',
      prompt: 'İki kişi, ikisinin de istediği bir şey için pazarlık etsin. Konuşma ilerledikçe hangisinin daha çok seçeneği olduğu değişsin.',
      constraints: 'Güç dengesini bir tehdit yerine konuşmaya giren yeni bir bilgi değiştirsin.',
    },
  },
  'silent-answer': {
    skills: ['alt-metin', 'diyalog'],
    gain: 'Bir hareketin suskunluğa nasıl yeni bir anlam verdiğini göster.',
    hint: 'Cevapsız bırakılan sözün ardından küçük bir davranış yaz. Örneğin biri bir eşyayı kendine doğru çekebilir ya da elindekini diğerine uzatabilir. Hareketin yokluğunda okurun bu sessizliği nasıl anlayacağını düşün.',
    examples: [
      'Kırık bir kavanoz kapağını onaran ev arkadaşlarından birinin tornavidayı diğerine uzatması.',
      'Keşif gemisinden dönen kardeşine kırgın birinin onun kullandığı eski kupayı çıkarması.',
      'Bir barışma anısını yıllar sonra yazarken aklında kalan tek el hareketini anlatmak.',
    ],
    revision: {
      constraints: 'Suskunluğun anlamını bir jest veya davranış aracılığıyla değiştir. Karakterlerin sessizliğini anlatıcı yorumuyla açıklama.',
    },
  },
  'shared-phrase': {
    skills: ['tekrar', 'alt-metin'],
    gain: 'Aynı aile sözünün bir yerde destek, başka yerde sınır olmasını yaz.',
    hint: 'Aile içinde hemen tanınacak, gündelik bir söz seç. İlk sahnede o sözden sonra birinin anlatmaya devam edebileceği bir boşluk bırak. İkincide cevabın nasıl kesildiğine bak.',
    examples: [
      'Yolculuğa çıkana güven veren bir aile sözünün yıllar sonra bir vedayı bitirmesi.',
      'Arşivindeki rüyaları hiç açmayan iki kuşaktan birinin çocuğu yatıştırmak, diğerinin geçmişi konuşmamak için aynı sözü kullanması.',
      'Önemsiz bir aksiliği geçiştirirken iyi gelen aile sözünün, uzun bekleyişten bıkan bir akrabayı susturması.',
    ],
  },
  'speaker-voices': {
    skills: ['diyalog', 'sozcuk-secimi'],
    gain: 'Konuşanları düşündükleri ve cümle kurdukları biçimlerden ayır.',
    hint: 'Biri ölçülerden, biri örneklerden, biri sorulardan yola çıkabilir. Bu yalnızca bir yol. Aynı öneriye birinin hemen atılması, diğerinin sözünü dolandırması, üçüncüsünün bir kelimeyi düzeltmesi de üç ayrı ses duyurabilir.',
    examples: [
      'Bir bulutun miras kalıp kalamayacağına karar veren üç aile üyesi.',
      'Yolunu kaybeden bir keşif ekibinin hangi işareti izleyeceğini tartışması.',
      'Birlikte büyümüş üç arkadaşın, eskiden hepsini güldüren bir şakayı yeni tanıştıkları biriyle paylaşıp paylaşmamaya karar vermesi.',
    ],
    revision: {
      prompt: 'Ortak bir karar almaya çalışan üç kişinin konuşmasını yaz. Her birinin düşünme ve kendini ifade etme biçimi diğerlerinden ayırt edilebilsin.',
      constraints: 'Konuşmacıları isimleriyle belirtme. Sözcük seçimi, cümle ritmi ya da bir konuya yaklaşma biçimi kimin konuştuğunu belli etsin.',
    },
  },
  'overheard-promise': {
    skills: ['gerilim', 'alt-metin'],
    gain: 'Aynı konuşmayı iki dinleyici için farklı anlamlara aç.',
    hint: 'Sözü alan kişinin bildiği küçük bir ayrıntıyı seç. Kulak misafiri o ayrıntıyı kaçırdığında bir zamir, bir yer adı veya sıradan bir fiil onun için başka bir şeye dönüşebilir.',
    examples: [
      'Arka koltukta oturan bir çocuğun, yetişkinlerin taşınma sözünü kısa bir gezi vaadi sanması.',
      'Bir kalede verilen dönüş sözünün, kapıdaki nöbetçi için kaçış planı gibi duyulması.',
      'Yan odada söylenen bir sözün çocuklukta yanlış, yıllar sonra bambaşka hatırlanması.',
    ],
    revision: {
      prompt: 'İki kişinin verdiği bir sözü, kulak misafiri olan birinin de duyacağı biçimde yaz. Sözü alanla dışarıdan duyan kişi, duyduklarından farklı anlamlar çıkarsın.',
      constraints: 'Kulak misafirine yöneltilmiş bir açıklama ekleme. Sözün farklı anlaşılmasına, iki dinleyicinin bildikleri arasındaki fark yol açsın.',
    },
  },
  'bag': {
    skills: ['sezdirme', 'karakter'],
    gain: 'Bir karakteri çantasındaki seçilmiş eşyalarla tanıt.',
    hint: 'Çantayı baştan sona saymak yerine bir eşyanın niçin orada durduğunu düşün. Özenle paketlenmiş önemsiz bir şey de, elinin hemen altında tuttuğu kullanışlı bir eşya da bir alışkanlığı belli edebilir.',
    examples: [
      'İlk kez evden tek başına ayrılan bir çocuğun çantası.',
      'Gezici bir aşçının tamir malzemelerini yemek gereçlerinden ayrı tutması.',
      'Rüya toplayan bir gezginin unutmamak için yanına aldığı tek gündelik eşya.',
    ],
    revision: {
      constraints: 'Karakterin bir eşyayı çantadan çıkarması ya da çantada bırakması, onunla ilgili bir izlenim versin.',
    },
  },
  'small-injustice': {
    skills: ['psikoloji', 'neden-sonuc'],
    gain: 'Birinin kendine tanıdığı ayrıcalığın başkasına nasıl dokunduğunu göster.',
    hint: 'Karakter kendine karşı cömert bir gerekçe bulsun. Gerekçeyi yazdıktan sonra sahneyi öbür kişinin gündeliğiyle düşün. Küçük bir gecikme bile ayrıcalığın bedelini görünür kılabilir.',
    examples: [
      'Ortak tatilde pencere kenarındaki yatağı kendine ayıran bir arkadaş.',
      'Kış için saklanan son tohumu, sırada bekleyenlerden önce kendi bahçesine ayıran bir köy büyüğü.',
      'Bir aile büyüğünün herkese önerdiği dinlenme kuralını yalnız kendine ayrı uygulaması.',
    ],
  },
  'borrowed-coat': {
    skills: ['catisma', 'psikoloji'],
    gain: 'İki sahici arzuyu aynı seçimde hissettir.',
    hint: 'Kâğıdın iki yanına karakterin her seçenekte ne kazanacağını yaz. Bir tarafın çok kolay göründüğünü fark edersen onun da özlenebilecek yanını düşün. Sahneye kararın yaklaştığı küçük bir işle başlayabilirsin.',
    examples: [
      'Ödünç bir paltoyu geri vermekle ona bağlı anıyı bir gün daha yanında tutmak arasında kalmak.',
      'Başka bir gezegene yerleşmek için seçilen birinin yakın dostuyla aynı yerde yaşama arzusunu tartması.',
      'Özlediği bir yere dönmekle yeni kurduğu düzene alan açmak isteyen biri.',
    ],
    revision: {
      title: 'İki arzu arasında',
      prompt: 'Bir karakterin birbirine zıt iki arzusu arasında kaldığı bir an yaz. Birini seçerse öbüründen neyi kaybedeceği sahnede anlaşılabilsin.',
    },
  },
  'private-ritual': {
    skills: ['psikoloji', 'sezdirme'],
    gain: 'Küçük bir alışkanlıktan birinin kendine ayırdığı alanı sezdir.',
    hint: 'Ritüeli yazarken en çok özen gösterilen hareketi fark et. O hareket bu kez yarım kalırsa karakterin hemen ardından neye eli gider? Buradan ritüelin anlamını kendin de keşfedebilirsin.',
    examples: [
      'Uyumadan önce silinmiş telefon numaralarını kâğıda geçiren biri.',
      'Eski bir tanrıdan kalma küçük bir töreni artık inanmadığı hâlde sürdüren biri.',
      'Yağmur dinince her sabah aynı taşa oturan birinin ilk kez başka bir yere yönelmesi.',
    ],
    revision: {
      prompt: 'Bir karakterin yalnız kaldığında yaptığı küçük bir ritüeli yaz. Bugün bir yabancı, aksilik ya da kendi tereddüdü ritüelin akışını değiştirsin.',
      constraints: 'Ritüelin önemini geçmişini özetlemeden duyur. Değişen adımın karakter için ne taşıdığına yazarken karar verebilirsin.',
    },
  },
  'old-rule': {
    skills: ['gelisim', 'neden-sonuc'],
    gain: 'Aynı alışkanlığı iki ayrı durumda sınayarak karakterdeki değişimi göster.',
    hint: 'Kuralın bir zamanlar gerçekten neyi koruduğunu düşün. İkinci sahnede benzer bir hareketi yeniden kur. Bu kez koşullardaki küçük bir fark, hareketin eski anlamını taşıyıp taşımadığını sınasın.',
    examples: [
      'Her sorun için önce susmayı öğrenen birinin yetişkinliğinde yardım istemesi gereken bir an.',
      'Büyünün ancak kimse bakmazken kullanılması kuralına uyan bir çırağın bir kalabalık önünde kalması.',
      'Her ayrılıkta geri dönüş bileti alan birinin ilk kez tek yön bilet alması.',
    ],
  },
  'former-friend': {
    skills: ['karakter', 'bakis-acisi'],
    gain: 'Başkalarının tanıdığı kişiyle kendi başına kalan kişiyi aynı karakterde bir araya getir.',
    hint: 'Yorum yapan yakının karakteri hangi koşulda tanıdığını düşün. Onun bildiği hâl, eski dostunun yanında bambaşka bir davranışa yer açabilir. İki tarafı da haklı çıkaran küçük bir ayrıntı ara.',
    examples: [
      'Unutkan denen birinin eski dostunun çayını yıllar sonra hâlâ aynı ölçüyle hazırlaması.',
      'Mürettebatın sakin bildiği bir kaptanın çocukluk arkadaşı gelmeden kabininde saklayacak yer araması.',
      'Herkese karşı ketum olan birinin eski okul arkadaşına vermek üzere dönüp dolaşıp aynı açık sözlü mektubu yeniden yazması.',
    ],
    revision: {
      constraints: 'Yakının gördüğü kişiyle yalnız kalan kişi arasındaki farkı gözlemlenebilen bir davranıştan çıkaralım. İki izlenimin de kendi koşullarında doğru olması mümkün.',
    },
  },
  'last-ferry': {
    skills: ['gerilim', 'catisma'],
    gain: 'Daralan zamanı, çevredeki değişimlerle ve karakterin seçenekleriyle hissettir.',
    hint: 'Karakterin iki işi de neden şimdi yapmak istediğini düşün. Saate tekrar bakmak yerine kalabalığın seyrelmesi ya da kapanan bir kapı gibi değişimi izle.',
    examples: [
      'Son vapura yetişmekle iskelede birine yardım etmek arasında kalmak.',
      'Sis çökmek üzereyken yolunu aydınlatan son ışığı evine mi, arayan kişiye mi tutacağını seçmek.',
      'Kalkmak üzere olan bir minibüsün kapısında akla gelen, ertelenemeyecek bir konuşma.',
    ],
    revision: {
      title: 'Zamanla yarış',
      prompt: 'Zamanı daralan bir karakter, ikisi de önem taşıyan iki seçenek arasında kalsın. Kararını geciktirdikçe seçeneklerinden biri zorlaşsın.',
      constraints: 'Kalan süreyi en fazla bir kez söyle. Daralmayı daha sonra çevrede gözlemlenebilen bir değişimle hissettir.',
    },
  },
  'consequence-chain': {
    skills: ['neden-sonuc', 'catisma'],
    gain: 'Bir iyiliğin, birbirinden doğan sonuçlarla başka birini nasıl zorladığını yaz.',
    hint: 'Arka arkaya olan olaylar kendiliğinden bir zincir kurmaz. Her adımda bir öncekini silmeyi dene. Sonraki olay hâlâ aynı biçimde oluyorsa aradaki bağı güçlendir.',
    examples: [
      'Bir öğrencinin nöbetini devralma kararının, göremediği bir başka öğrencinin planını bozması.',
      'Bir masalda devin yolunu kısaltan iyiliğin küçük bir köyün suyunu kesmesi.',
      'Bir kardeşi kötü haberden koruma kararının, başka bir kardeşin yardım istemesini zorlaştırması.',
    ],
  },
  'visible-seal': {
    skills: ['dramatik-ironi', 'gerilim'],
    gain: 'Okurla karakterin bildikleri arasındaki farktan gerilim yarat.',
    hint: 'Önce okurun bilmesi gereken tek şeyi seç. Karakterin daha sonra vereceği karar, elindeki bilgilerle doğru görünebilmeli. Okuru endişelendiren ufak bir hazırlık çoğu zaman yeterlidir.',
    examples: [
      'Yanlış kişiye götürülen bir paket ve hatayı baştan gören okur.',
      'Bir yankıyı yardım çağrısı sanan bir yolcunun, çanın aslında terk edilmiş bir madenin otomatik uyarısı olduğunu bilmemesi.',
      'Yıllardır kayıp sanılan birinin geri döndüğünü okurun, aile yemeğindeki ev sahibinden önce öğrenmesi.',
    ],
    revision: {
      title: 'Okurun bildiği sır',
      prompt: 'Okurun bildiği fakat karakterin henüz bilmediği bir gerçek üzerinden gerilim oluştur. Karakterin kendi bilgisiyle makul görünen davranışları, okurun bildiği gerçek nedeniyle farklı bir anlam kazansın.',
      constraints: 'Okura gerekli bilgiyi karakterden önce ver. Gerilimi karakterin bilgisizliği nedeniyle yapay veya mantıksız davranması üzerine kurma.',
    },
  },
  'changed-objective': {
    skills: ['neden-sonuc', 'gelisim'],
    gain: 'Başarısızlığın ortaya çıkardığı bilgiyle karaktere yeni bir yön ver.',
    hint: 'İlk hedefi bir cümlede ifade et. Karakter başaramadığında yeni bir yol seçebilmek için ne öğrenmiş olmalı? Son eylemin iki hedef arasındaki farkı gösterebileceği bir an seç.',
    examples: [
      'Aile defterini geri alamayan birinin asıl aradığı tanığı bulması.',
      'Yanlış gezegene inen bir kâşifin eli boş dönmek yerine orada daha önce yaşayanları araştırmaya karar vermesi.',
      'Çalınan çalgısını bulamayan birinin ilk kez kendi bestesini çalabileceği başka bir yol keşfetmesi.',
    ],
  },
  'planted-tool': {
    skills: ['beklenti', 'neden-sonuc'],
    gain: 'Bir çözümün ipucunu, daha önce kendi işi olan bir ayrıntıya yerleştir.',
    hint: 'İlk kullanım sırasında araçla gerçekten bir iş gör. Esnediğini, saydam olduğunu ya da ancak bir yönde açıldığını o sırada öğrenebiliriz. İkinci sahnede işe yarayacak şey tam olarak bu özellik olsun.',
    examples: [
      'Bir lastiğin önce kavanoz açmak, sonra kayan bir parçayı sabitlemek için kullanılması.',
      'Çevresindeki ışığı biriktiren bir masal aynasının, karanlık bir geçitte başka bir işe yaraması.',
      'Bir denizcinin düğüm atarken kullandığı işaretin, daha sonra başka birinin bıraktığı yolu tanımasını sağlaması.',
    ],
    revision: {
      prompt: 'Bir aracın ilk işinde kullanılan bir özelliğini göster. Sonraki bir sahnede karakter aynı özellikten yararlanarak bambaşka bir engeli aşsın.',
      constraints: 'Aracın ilk kullanımı kendi başına gerekli olsun. Sonradan işe yarayan özelliği okur daha önce görmüş olmalı.',
    },
  },
  'viewpoint': {
    skills: ['bakis-acisi', 'karakter'],
    gain: 'Olayları sabit tutup algının anlatımı nasıl değiştirdiğini dene.',
    hint: 'Değişmeyecek olayları önce bir kenara not al. Sonra iki kişi için de haklı görünmenin neye bağlı olduğunu düşün. Birinin kanıt saydığı bir hareket, öteki için öylesine yapılmış olabilir.',
    examples: [
      'Yıllardır bakılmayan bir ağacın kesilmesi konusunda aynı bahçeyi paylaşan iki tutum.',
      'Yüzyıllar sonra açılan bir mezarda bir arkeoloğun ve mezarın nöbetçisinin gördükleri.',
      'Aile tarifini değiştiren kişiyle eski ölçüleri korumak isteyen akrabasının aynı yemeği anlatması.',
    ],
  },
  'limited-witness': {
    skills: ['bakis-acisi', 'beklenti'],
    gain: 'Sınırlı gözlemlerden inandırıcı bir çıkarım kur.',
    hint: 'Karakterin tanık olduğu kısa bir ses, hareket ya da gölgeyle başla. Okur, onun bu işareti neden öyle yorumladığını anlayabilsin. Sonucun doğru olup olmadığını açık bırakabilirsin.',
    examples: [
      'Arka odadaki bir olayın hemen sonrasını o odaya giremeyen bir tanığın gözünden yazmak.',
      'Sis içinde görünmeyen bir teknenin yönünü çan sesinden çıkarmaya çalışmak.',
      'Bir çocuğun gece koridordan gelen kısa bir konuşmadan ertesi güne dair bir sonuç çıkarması.',
    ],
    revision: {
      prompt: 'Bir olaya doğrudan erişemeyen bir karakteri yaz. Duyduğu ya da gördüğü sınırlı bilgilerden yola çıkarak bir sonuca varsın.',
      constraints: 'Karakterin erişebildiği ayrıntılarla kal. Vardığı sonucun, elindeki bilgilerle neden akla yatkın olduğunu hissettir.',
    },
  },
  'unreliable-postcard': {
    skills: ['guvenilirlik', 'alt-metin'],
    gain: 'Anlatıcının söyledikleriyle kendi ayrıntıları arasındaki çatlağı görünür kıl.',
    hint: 'Anlatıcının kime iyi görünmeye çalıştığını düşün. Kendisine verdiği küçük bir mazeret de işe yarayabilir. Okur için önemli olan ayrıntı, onun için kolayca geçiştirilecek bir şey olsun.',
    examples: [
      'Bir yolculuğun iyi geçtiğini söyleyen kartpostalda durmadan başka bir yere taşınmak zorunda kalındığının anlaşılması.',
      'Günlüğünde artık kimseyi beklemediğini yazarken her akşam sokak lambasının yanışını kaydeden biri.',
      'Bir seferi kusursuz anlatan kaptanın, fark etmeden gemide dönüşe hazırlanan tek kişinin kendisi olduğunu belli etmesi.',
    ],
    revision: {
      title: 'Anlatıcının sakladığı',
      prompt: 'Bir anlatıcının yaşadığı bir olayı olduğundan farklı göstermeye çalıştığı kısa bir metin yaz. Anlatıcının iddiasıyla aktardığı bir ayrıntı arasında çelişki oluşsun.',
      constraints: 'Kartpostal, mektup, günlük, konuşma ya da iç monolog kullanabilirsin. Çelişkiyi okurun kendi başına fark edebileceği kadar açık bırak.',
    },
  },
  'narrative-distance': {
    skills: ['bakis-acisi', 'atmosfer'],
    gain: 'Anlatıyı geniş bir çevreden tek bir kişinin duyumuna yaklaştır.',
    hint: 'Bakışı bir anda zihne atlatmak yerine aradaki mesafeyi bir ses ya da hareketle kapatabilirsin. Rüzgârın çevrede yaptığından, önce bir giysiyi sonra giysinin altındaki teni nasıl etkilediğine yaklaş.',
    examples: [
      'Kalabalık bir salonda alkıştan tek bir kişinin duyduğu gömlek sürtünmesine inmek.',
      'Kar yağmış bir vadiden, tepenin ucunda duran yürüyüşçünün soğuyan dizine yaklaşmak.',
      'Uzay istasyonunun dönüşünden tek bir insanın dengesini bulmak için tuttuğu nefese geçmek.',
    ],
    revision: {
      prompt: 'Geniş bir çevre betimlemesiyle başla. Anlatıyı yavaş yavaş tek bir karakterin kişisel algısına, oradan da bedensel bir duyumuna yaklaştır.',
      constraints: 'İlk bakışta çevreye dışarıdan bak. Yaklaşırken algısını izlemeye başladığın karakterde kal.',
    },
  },
  'old-narrator': {
    skills: ['bakis-acisi', 'guvenilirlik'],
    gain: 'Geçmişi yaşayan sesle yıllar sonra anlatan sesi birbirinden ayır.',
    hint: 'İşe o günkü gerekçeyi, o gün doğru olabilecek bir dille yazarak başla. Ardından bugünkü anlatıcının nerede duraksadığına veya hangi ayrıntıya beklenmedik bir önem verdiğine bak.',
    examples: [
      'Yıllar sonra içeriği öğrenilen bir mektubu açmama kararı.',
      'Çocukluğunda öğretmeninin davetini geri çeviren birinin o davetin kime daha yapıldığını öğrenmesi.',
      'Başka bir dünyaya açılan geçide girmeyen bir anlatıcının, yıllar sonra çocuğuna o anı anlatması.',
    ],
    revision: {
      prompt: 'Bir anlatıcı, yıllar önce elindeki bir olanağı geri çevirdiği anı hatırlasın. O günkü gerekçeleriyle bugünkü yorumunu aynı sahnede ayırt edilebilir kıl.',
      constraints: 'Geriye bakan anlatıcı, kararın o gün bilmediği bir sonucunu öğrensin. Sonucu doğrudan açıklamadan bu bilginin anlatımını etkilemesini sağla.',
    },
  },
  'chorus-voice': {
    skills: ['bakis-acisi', 'guvenilirlik'],
    gain: 'Bir topluluğun “biz” dediğinde hangi kişileri dışarıda bıraktığını duyur.',
    hint: 'Topluluğun kendisi için anlatmayı sevdiği bir hikâye seç. Herkesin aynı biçimde davrandığını söylerken birinin adı geçmiyorsa, bu boşluğu o kişinin bıraktığı küçük bir iz görünür kılabilir.',
    examples: [
      'Kapanan dükkânı anlatan mahalle ile oradan yıllarca alışveriş etmiş gezici bir satıcı.',
      'Uzun bir uzay yolculuğunu gururla anlatan ekip ve yolculuğa göründüğünden daha çok emek veren bir çocuk.',
      'Aile albümünü düzenleyen kardeşlerin her fotoğrafta eksik bıraktığı birinin izi.',
    ],
    revision: {
      prompt: 'Bir topluluk bir olayı birinci çoğul kişiyle anlatsın. Anlatı ilerledikçe, topluluğun kendinden saymadığı ya da dışarıda bıraktığı birinin varlığı sezilsin.',
      constraints: 'Topluluğun “biz” sesinde kal. Dışarıda kalan kişinin yeri, topluluğun neyi gördüğünden, geçiştirdiğinden ya da aktarma biçiminden anlaşılsın.',
    },
  },
  'scarcity-rule': {
    skills: ['dunya-kurma', 'sezdirme'],
    gain: 'Kıt bir kaynağa kimin erişebildiğini gündelik bir alışverişle göster.',
    hint: 'İlk gelenin her zaman önce alınmadığı bir sıra düşün. Birinin daha erken ilerlemesini sağlayan şey bir kap, akrabalık ya da daha önce verilmiş bir söz olabilir.',
    examples: [
      'Su payı için kabını tarttırması gereken bir müşteri.',
      'Güneş saatinin ödünç alınabildiği bir yeraltı yerleşiminde sırada beklemek.',
      'Uzun süren bir kışta kalan odunun önce hangi evlere gittiğinin anlaşılması.',
    ],
    revision: {
      constraints: 'Kaynağı kimin edinebildiğini, değiş tokuşun ya da bekleyişin içinden göster. Kuralın geçmişini anlatmana gerek yok.',
    },
  },
  'bridge-border': {
    skills: ['dunya-kurma', 'sozcuk-secimi'],
    gain: 'Bir jestin, sözün ya da eşyanın anlamını bulunduğu çevreyle birlikte kur.',
    hint: 'Karakterin aynı sözü iki yerde de aynı niyetle söylemesine izin ver. Biri davet, öteki bir vedalaşma duyuyorsa farkı ona verilen karşılık gösterebilir.',
    examples: [
      'Bir köprünün iki yakasında aynı selamın ikram ya da randevu talebi sayılması.',
      'Resmî bir sofrada nezaket olan suskunluğun bir aile mutfağında küskünlük sayılması.',
      'İki gezegenden birinde misafirlik, diğerinde yas için kapıda bırakılan boş kâse.',
    ],
    revision: {
      prompt: 'Bir karakter, iki farklı toplumsal ya da kültürel çevrede aynı davranışın, sözün veya nesnenin farklı anlamlar taşıdığını fark etsin.',
      constraints: 'Aynı işaretin iki çevrede nasıl karşılandığını göster. Farkı karakterin başına gelenlerden anlayabilelim.',
    },
  },
  'public-calendar': {
    skills: ['dunya-kurma', 'catisma'],
    gain: 'Bir takvim geleneğinin gündelik hayatı nasıl biçimlendirdiğini göster.',
    hint: 'Bir zilin çalmadığı, dükkânların açılmadığı ya da kimsenin saat söylemediği bir gün işe yarayabilir. Böyle bir günde normalde kolay olan bir işin kimler için değiştiğini düşün.',
    examples: [
      'Bir nehir toplumunda takvim dışı gün boyunca suyun iki yakası arasında mektup taşınmaması.',
      'Gün sayılmadığı için doğum günü kutlaması ertelenen bir çocuğun o günü kendine saklaması.',
      'Uzun gecenin artık günler arasında sayılmadığı bir yerde vardiyayı evde geçiren biri.',
    ],
    revision: {
      prompt: 'Kendi takviminde adı olmayan bir günü yaşayan bir toplum düşün. O güne rastlayan sıradan bir işi yaz. Karakterin neyi yapabildiğinden, neyi ertelediğinden takvimin hayatı nasıl düzenlediğini anlayalım.',
      constraints: 'Günün kökenine girmek yerine o gün değişen bir gündelik alışkanlığı izle.',
    },
  },
  'repair-institution': {
    skills: ['dunya-kurma', 'neden-sonuc'],
    gain: 'Bir kurumun yararını ve yükünü aynı gündelik işte göster.',
    hint: 'Yetkili kişinin de kuralı sürdürmek için sahici bir gerekçesi olsun. Arıza çıktığında kim bekleyebiliyor, kim kendi çözümünü deniyor? Yazmaya bozulan şeyin kullanıldığı son andan başlayabilirsin.',
    examples: [
      'Kış bastırırken köyde soba borusuna yalnızca bir loncanın dokunabilmesi.',
      'Uzay istasyonunun hava kapısı bozulunca vardiyası biten tek yetkiliyi beklemek.',
      'Yerel çalgılardan birinin onarım sırasında aileden başkasına emanet edilmesinin tabu olduğu bir yer.',
    ],
    revision: {
      prompt: 'Bir yerde tamir işlerini yalnızca yetkili kişiler yapabilsin. Sıradan bir arızanın ardından insanların bu düzenle nasıl yaşadığını yaz.',
      constraints: 'Yetkinin işe yaradığı bir yanla insanları zorladığı bir yan duyulsun. Kurumun geçmişini yazman gerekmiyor.',
    },
  },
  'layered-place': {
    skills: ['dunya-kurma', 'catisma'],
    gain: 'Eski bir yapının düzeninin bugünkü hayatı nasıl etkilediğini yaz.',
    hint: 'Mekânın eskiden ne işe yaradığını bilen kişi bir köşeyi kestirme olarak kullanabilir. Bilmeyen, aynı köşeyi kullanılamaz sanabilir. İkisinin de halletmeye çalıştığı gündelik işi önce belirle.',
    examples: [
      'Kütüphaneye çevrilen bir hamamda sessizlik kuralıyla akustiğin çatışması.',
      'Aile evi olmuş bir deniz fenerinde misafir için yatacak yer hazırlanması.',
      'Seraya çevrilen eski bir gözlemevinin hareketli panjurlarıyla ışığı bitkilere ulaştırmak.',
    ],
    revision: {
      constraints: 'Eski işlevi bilen ve bilmeyen iki kişinin aynı fiziksel engelle nasıl baş ettiğini göster.',
    },
  },
  'sentence-rhythm': {
    skills: ['ritim', 'duzenleme'],
    gain: 'Cümlelerin uzunluğu ve bağlarıyla okuma temposunu değiştir.',
    hint: 'İki sürümü de içinden ya da sesli oku. İlkinde sesin nerede duruyor, ikincisinde hangi iki hareket aynı nefese sığıyor? Okura vereceğin zamanı cümlenin biçimiyle ayarlayabilirsin.',
    examples: [
      'Bir tekne kıyıya yanaşırken yapılan küçük düzeltmeler.',
      'Evden çıkmadan önce eşyalarını toplayan birinin hızlı ve ağır okunan iki anlatımı.',
      'Kanatlarını yeni kullanmaya başlayan bir mitoloji yaratığının aynı kalkışını iki tempoda yazmak.',
    ],
    revision: {
      prompt: 'Seçtiğin kısa bir hareket dizisini iki paragrafta yaz. İlkinde kısa ve kesik, ikincisinde birbirine bağlanan ve uzayan cümlelerle iki farklı okuma temposu oluştur.',
    },
  },
  'precise-verbs': {
    skills: ['sozcuk-secimi', 'duzenleme'],
    gain: 'Yükü zarflara bırakmadan eylemi veya tepkiyi daha kesin fiillerle anlat.',
    hint: 'Bir yerde “yaptı”, “gitti” ya da “baktı” yazdığında eylemin neye benzediğini yeniden düşün. “Dikkatle baktı” dediğin yerde kişi iz sürüyor, karşılaştırıyor ya da bir kusur mu arıyor? Önce anlamı seç, sonra fiili.',
    examples: [
      'Devrilmek üzere olan bir masayı tutan birinin hareketlerini kesinleştirmek.',
      'Günlükte bir haberi aldığında ne yaptığını anlatan genel fiilleri gözden geçirmek.',
      'Gündelik bir yemeğin hazırlanışını, aynı fiili tekrar etmeden işlemin kendisini duyuracak biçimde yazmak.',
    ],
    revision: {
      prompt: 'Bir eylemi genel fiillerle anlattığın kısa bir metin yaz ya da önceden yazdığın bir parçayı seç. Ardından fiilleri daha kesin olanlarla değiştirerek metni yeniden yaz.',
      constraints: 'Fiili bir zarfla güçlendirmek yerine, eylemin nasıl gerçekleştiğini fiilin kendisiyle duyurmayı dene.',
    },
  },
  'extended-image': {
    skills: ['imge', 'tekrar'],
    gain: 'Bir nesneyle kurduğun imgenin zamanla başka bir anlam taşımasını sağla.',
    hint: 'Nesnenin gerçekten yaptığı bir şeye tutun. Bir menteşe açılır, ses çıkarır, zamanla gevşer. Bu değişikliklerin hangisi anlattığın duyguya eşlik edebilir? Aynı benzetmeyi yeniden adlandırman gerekmez.',
    examples: [
      'Bir vedada el değiştiren şemsiyenin sonra ilk kez tek başına kullanılması.',
      'Umudun ilk başta işe yarayıp sonra gölgede unutulan bir tohum kabıyla değişmesi.',
      'Yabancı bir evde duvara asılan boş bir çerçevenin giderek aidiyet duygusuna yaklaşması.',
    ],
    revision: {
      prompt: 'Bir duyguyu veya düşünceyi, sahnedeki bir nesnenin özelliklerinden doğan bir imgeyle anlat. Metin ilerledikçe bu imgenin taşıdığı anlam değişsin.',
      constraints: 'İmgeyi kurduktan sonra benzetmeyi yeniden açıklamak yerine nesnenin değişen hâline ya da kullanımına dön.',
    },
  },
  'intentional-ellipsis': {
    skills: ['anlatim-ekonomisi', 'sezdirme'],
    gain: 'Bir açıklamayı çıkarırken taşıdığı anlamı çevresindeki metne dağıt.',
    hint: 'Sildiğin cümlenin okura ne verdiğini bir kenara not et. Sonra o bilgiyi bir ayrıntının, bir zaman atlamasının ya da karşıdaki kişinin davranışının taşıyıp taşıyamayacağını dene.',
    examples: [
      'Yıllardır saklanan bir gerçeğin itiraf edildiği cümleyi çıkarıp itirafı başka yerlerden anlaşılır kılmak.',
      'Bir denemede başa konmuş sonucu kaldırıp örneklerden duyurmak.',
      'Bir günlükte neden dönülemeyeceğini açıklayan cümleyi çıkarıp yazının ritmini ve duraklarını yeniden kurmak.',
    ],
    revision: {
      prompt: 'Kendi metninden anlam açısından önemli bir açıklama cümlesini çıkar. Çevresindeki anlatımı, o anlam hâlâ sezilebilecek biçimde düzenle. Hazır bir parçan yoksa önce kısa bir paragraf yaz.',
      constraints: 'Çıkardığın açıklamayı başka sözlerle geri koyma. Okurun anlamı kurmasına yardım edecek bir ayrıntı, tepki veya geçiş yeterli olabilir.',
    },
  },
  'lexical-register': {
    skills: ['uslup', 'sozcuk-secimi'],
    gain: 'Resmî bir metinde anlatıcının kişisel yakınlığını dil yoluyla belli et.',
    hint: 'Başlangıçta anlatıcıyı kişisiz kılan bir alışkanlık seç. Ad yerine kayıt numarası kullanmak ya da özneyi gizlemek bir işe yarayabilir. Tanıdığı kişi kayda girince anlatıcının seçtiği ilk farklı sözcüğe dikkat et.',
    examples: [
      'Kayıp eşya kaydında tanıdık bir şemsiyenin ortaya çıkması.',
      'Eski bir seferin envanterinde anlatıcının çocukluk oyuncağına benzeyen bir parçanın bulunması.',
      'Bir ada yönetiminin yoklama listesinde anlatıcının yıllardır duymadığı bir adın geçmesi.',
    ],
    revision: {
      constraints: 'Belge biçimi ve anlatıcı aynı kalsın. Resmî sesin gevşemesini sözcüklerin ya da cümlelerin arasından duyur.',
    },
  },
  'misdelivered-letter': {
    skills: ['beklenti', 'karakter'],
    gain: 'Mektuptaki küçük bir ayrıntıyla karakterin kendine bakışını sars.',
    hint: 'Karakterin mektuptan önce neye emin olduğunu düşün. Tek bir ad, tarih ya da kelime bu inancı sarsmaya yeter. Mektubun peşine düşeceği bir olay örgüsü kurmak zorunda değilsin.',
    examples: [
      'Biri için yazılan mektupta çocukluk lakabının aynısına rastlamak.',
      'Bir çırağın kendi yaptığı eşyadan başka birine yazılan mektupta söz edildiğini görmek.',
      'Yüzyıllar önce gönderilmiş bir mektubun, okurun kendine ait sandığı bir hatırayı tarif etmesi.',
    ],
    revision: {
      prompt: 'Bir karakter, yanlış adrese gelen bir mektupta kendisi hakkında bildiğini sandığı bir ayrıntıya rastlasın. Mektubu okuduğu anı yaz.',
      constraints: 'Mektubun tamamını aktarmak yerine karakterin durup yeniden okuduğu bir parçayı kullan.',
    },
  },
  'found-footnote': {
    skills: ['deney', 'guvenilirlik'],
    gain: 'Ana metnin sıradan görünen diline, dipnotla ikinci bir anlam aç.',
    hint: 'Kılavuzun olağan işlevini belirledikten sonra dipnotun temas edeceği iki sözcüğü işaretle. Bu sözcükler ikinci kez okunduğunda kullanıcının eli nereye gider? Okurun atacağı küçük adım orada olabilir.',
    examples: [
      'Bir ev bitkisi kılavuzunda ışık ölçüsünün, aynı zamanda odada saklı bir şeyin yerini tarif etmesi.',
      'Bir aile yadigârı saatin kılavuzundaki “geri” ve “bekle” sözcüklerinin dipnotla değişmesi.',
      'Yapay bir ayın gece bakımını anlatan kılavuzun dipnotunda geceyi kimin seçtiğine dair bir iz.',
    ],
  },
  'constraint-collage': {
    skills: ['deney', 'sezdirme'],
    gain: 'Farklı kısa metinleri yan yana getirerek söylenmemiş bir hikâye kur.',
    hint: 'Her parça okura aynı tür bilgiyi vermesin. Biri zamanı belli ederken diğeri bir alışkanlığın bozulduğunu ya da bir şeyin neden eksik olduğunu duyurabilir. Parçaların yerlerini değiştirip ilk çıkarımının nasıl değiştiğine bak.',
    examples: [
      'Bir fatura satırı, bir sesli mesaj ve bir bina ilanından anlaşılan bir taşınma.',
      'Bir gazete kupürü, bir günlük sayfası ve bir tren tarifesinden ortaya çıkan eski bir kayıp vakası.',
      'Bir rüya alışverişi listesi, bir teşekkür mektubu ve boş bırakılmış bir teslim kaydından iki kişinin ayrılığını çıkarmak.',
    ],
    revision: {
      prompt: 'Birbirinden bağımsız görünen üç kısa metin veya belge parçası oluştur. Bu parçalar birlikte okunduğunda doğrudan anlatılmamış bir hikâye ortaya çıksın.',
      constraints: 'Parçaları kendi sesleri ve biçimleriyle bırak. Aralarındaki bağı açıklayan bir metin ekleme.',
    },
  },
  'counterfactual-object': {
    skills: ['deney', 'neden-sonuc'],
    gain: 'Olağan dışı bir eşyayı okurun öğrenebileceği bir kuralla yaz.',
    hint: 'Eşya unutulmayı nasıl algılıyor? Herkes bir anlığına başka yere bakınca mı, ondan ümidi kesince mi? Kuralı baştan söylemek yerine eşyanın farklı koşullardaki davranışını yazabilirsin.',
    examples: [
      'Herkes unutunca geriye çalışan saatin sıradan bir randevuyu aksatması.',
      'Artık açılmayacağına inanıldığında kapağı açılan bir çocukluk kutusuyla yeniden karşılaşmak.',
      'Yıllardır kimsenin kullanmadığı bir müzik kutusunun bir insan onu hatırlayana dek ezgisini değiştirmesi.',
    ],
    revision: {
      title: 'Unutulan eşyanın kuralı',
      constraints: 'Nesnenin davranışı, değişik anlarda aynı kuraldan doğsun. Gündelik bir yükümlülüğe etkisini izle.',
    },
  },
  'story-in-negative-space': {
    skills: ['deney', 'dramatik-ironi'],
    gain: 'Bir kâğıttaki fiziksel izi iki ayrı insanın hayatına bağla.',
    hint: 'Arka yüzdeki izi bırakacak hareketi önce düşün. Geçmişi bilen bir anlatıcıya ihtiyacın yok. Kâğıda bakan iki kişinin izin farklı yanlarını görmesi, okurun bütünü kurması için yetebilir.',
    examples: [
      'Bir marangozun kâğıtta bıraktığı cetvel izinin bir öğrencinin yıllar sonra yaptığı çizime yön vermesi.',
      'Bir eski yıldız haritasının arkasındaki mürekkep lekesini iki ayrı kuşağın farklı anlaması.',
      'Bir çocuğun çizdiği evin arkasındaki silik rakamların yıllar sonra başka birinin anısına dokunması.',
    ],
    revision: {
      constraints: 'Karakterler izin neye ait olduğunu farklı nedenlerle fark etsin. Bağlantıyı kurmak okura kalabilir.',
    },
  },
} as const satisfies Record<string, OriginalGuidance>;
