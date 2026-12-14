import { additionalWritingExercises } from './additionalWritingExercises.ts';
import { originalExerciseGuidance } from './originalExerciseGuidance.ts';

export const exerciseCategories = {
  description: 'Betimleme ve atmosfer',
  dialogue: 'Diyalog ve alt metin',
  character: 'Karakter geliştirme',
  plot: 'Olay örgüsü ve gerilim',
  viewpoint: 'Bakış açısı ve anlatıcı',
  world: 'Dünya kurma',
  style: 'Edebi anlatım ve üslup',
  creative: 'Yaratıcı yazma',
} as const;

export const exerciseLevels = {
  starter: 'Başlangıç',
  intermediate: 'Orta',
  advanced: 'İleri',
} as const;

export const exerciseDurations = [5, 10, 15, 20, 'free'] as const;
export type ExerciseDuration = typeof exerciseDurations[number];
export type ExerciseCategory = keyof typeof exerciseCategories;
export type ExerciseLevel = keyof typeof exerciseLevels;

export type ExerciseBrief = { title: string; prompt: string; constraints: string };

type ExerciseDefinition = ExerciseBrief & {
  id: string;
  category: ExerciseCategory;
  level: ExerciseLevel;
  duration: ExerciseDuration;
  legacyDuration?: 3 | 7;
};

export const exerciseSkills = {
  'anlatim-ekonomisi': 'Anlatım ekonomisi',
  'alt-metin': 'Alt metin',
  atmosfer: 'Atmosfer',
  'bakis-acisi': 'Bakış açısı',
  beklenti: 'Okur beklentisi',
  betimleme: 'Betimleme',
  catisma: 'Çatışma',
  deney: 'Yaratıcı deneysellik',
  diyalog: 'Diyalog',
  'dramatik-ironi': 'Dramatik ironi',
  duyular: 'Duyusal anlatım',
  'dunya-kurma': 'Dünya kurma',
  duzenleme: 'Yeniden yazım',
  gelisim: 'Karakter gelişimi',
  gerilim: 'Gerilim',
  guvenilirlik: 'Anlatıcı güvenilirliği',
  imge: 'İmge',
  karakter: 'Karakter geliştirme',
  'neden-sonuc': 'Neden-sonuç',
  psikoloji: 'Karakter psikolojisi',
  ritim: 'Ritim',
  sezdirme: 'Sezdirme',
  'sozcuk-secimi': 'Sözcük seçimi',
  tekrar: 'Edebî tekrar',
  uslup: 'Üslup',
} as const;

type ExerciseSkill = keyof typeof exerciseSkills;
export type ExerciseGuidance = {
  gain: string;
  hint: string;
  examples: readonly [string, string, string, ...string[]];
  skills: readonly [ExerciseSkill, ...ExerciseSkill[]];
};
export type WritingExercise = ExerciseDefinition & ExerciseGuidance;

const originalExercises = [
  {
    id: 'room', category: 'description', title: 'Üç ayrıntıyla bir oda', level: 'starter', duration: 5, legacyDuration: 3,
    prompt: 'Bir odayı üç ayrıntıyla anlat. Seçtiğin ayrıntılar, orada yaşayan kişinin hayatını sezdirsin.',
    constraints: 'O kişiyi sahneye sokma. Üç ayrıntıdan biri odada bulunması beklenen bir şeyin yokluğu olsun.',
  },
  {
    id: 'sound-interval', category: 'description', title: 'Sesin kesildiği an', level: 'starter', duration: 5,
    prompt: 'Gece vardiyasının sonunda alışılmış bir ses kesiliyor. Çalışanın geriye kalan sesleri nasıl duymaya başladığını yaz.',
    constraints: 'Işığı ve görüntüleri betimleme. Sesin kaynağını ancak son cümleden önceki cümlede açığa çıkar.',
  },
  {
    id: 'station-tide', category: 'description', title: 'Bekleme salonunun iki hâli', level: 'intermediate', duration: 10,
    prompt: 'Bir istasyonun bekleme salonunu, önce beklenen biri gelmeden, sonra yanlış kişi geldikten hemen sonra anlat.',
    constraints: 'Her iki paragrafta aynı iki nesneye bak. Duyguların adını kullanmadan nesnelerin nasıl algılandığını değiştir.',
  },
  {
    id: 'cold-crossing', category: 'description', title: 'Şehrin soğuğu', level: 'intermediate', duration: 10,
    prompt: 'Birinin kış sabahı bir yokuşu çıkışını yaz. Soğuğu, bedeninin ve eşyalarının harekete verdiği tepkilerden duyuralım.',
    constraints: 'Derece, hava durumu ve mevsim adı verme. Yürüyenin bir kez durması gereksin.',
  },
  {
    id: 'empty-factory', category: 'description', title: 'Boş tezgâhlar', level: 'advanced', duration: 15,
    prompt: 'Kapanmış bir imalathaneyi o sabah işe gelmiş gibi gezen birinin gözünden yaz. Mekânın eski çalışma düzeni eşyaların yerinden anlaşılsın.',
    constraints: 'Geçmişe dönüş yapma. Bir işin nasıl yapıldığını doğrudan tarif etmek yerine tezgâhlar arasındaki güzergâhı kullan.',
  },
  {
    id: 'scent-arrival', category: 'description', title: 'Kokusu önce gelen', level: 'intermediate', duration: 10,
    prompt: 'Kapalı bir pazar yerinde yaklaşan bir değişikliği önce bir kokuyla sezdir. Karakter kokunun kaynağını izlerken mekânın düzeni de ortaya çıksın.',
    constraints: 'En fazla iki sıfat kullan. Kokunun kaynağını karakterin bir sonraki hareketini değiştirdiği anda göster.',
  },
  {
    id: 'dialogue', category: 'dialogue', title: 'Asıl konuyu söylemeden', level: 'starter', duration: 5,
    prompt: 'İki kişi tartışsın ama asıl konuyu bir kez bile söylemesinler. Okur, tartışmanın nedenini aralarındaki konuşmadan çıkarsın.',
    constraints: 'Konuşmanın görünürdeki konusu gündelik bir iş olsun. Alt metni açıklayan bir anlatıcı yorumu ekleme.',
  },
  {
    id: 'key-negotiation', category: 'dialogue', title: 'Anahtar kimde kalacak?', level: 'intermediate', duration: 10,
    prompt: 'Aynı binaya artık farklı nedenlerle girmek isteyen iki kişi tek anahtar üzerinde pazarlık etsin. Konuşma ilerledikçe hangisinin daha çok seçeneği olduğu değişsin.',
    constraints: 'Güç dengesi bir tehditten değil, konuşmaya giren yeni bir bilgiden dolayı değişsin.',
  },
  {
    id: 'silent-answer', category: 'dialogue', title: 'Cevapsız soru', level: 'intermediate', duration: 10,
    prompt: 'Birinin özür beklediği bir konuşma yaz. Diğeri yanıt vermek yerine ikisinin de gördüğü bir işle uğraşsın. Ne zaman konuşup ne zaman susulduğu sahneyi belirlesin.',
    constraints: 'Yalnızca bir soru işareti kullan. Suskunluğun anlamını bir jest değiştirsin.',
  },
  {
    id: 'shared-phrase', category: 'dialogue', title: 'Aynı cümlenin iki sahibi', level: 'advanced', duration: 15,
    prompt: 'Bir aile cümlesini iki ayrı kuşaktan karakterin ağzına yerleştir. Birinin teselli vermek için söylediği cümleyi diğeri bir konuşmayı kapatmak için kullansın.',
    constraints: 'İki kısa sahne yaz. Tekrarlanan cümle birebir aynı kalsın. Farkı, cümleden önceki ve sonraki replikler yaratsın.',
  },
  {
    id: 'speaker-voices', category: 'dialogue', title: 'İsimsiz üç ses', level: 'advanced', duration: 15,
    prompt: 'Üç kişi bir odada ortak bir karar almaya çalışıyor. Birinin düşüncesi ölçülere, diğerininki örneklere, üçüncüsününki sorulara yaslansın.',
    constraints: 'Konuşmacı adı, konuşma etiketi ve ağız taklidi kullanma. Ortadaki üç repliği silsen de kimin konuştuğu ayırt edilebilsin.',
  },
  {
    id: 'overheard-promise', category: 'dialogue', title: 'Perdenin öte yanı', level: 'intermediate', duration: 10,
    prompt: 'İki kişi, yakınlarında dinleyen biri olduğunu fark edince verdikleri sözü yarım bırakıyor. Sözün ilk hâlini konuştukları kişinin, son hâlini ise dinleyenin nasıl anlayacağını yaz.',
    constraints: 'Bir cümle yarıda kesilsin ve ancak sahnenin sonunda tamamlansın. Dinleyene replik verme.',
  },
  {
    id: 'bag', category: 'character', title: 'Çantanın içindekiler', level: 'starter', duration: 5,
    prompt: 'Bir karakteri çantasındaki eşyalarla tanıt. Adından, yaşından ve mesleğinden söz etmeden kim olduğunu sezdir.',
    constraints: 'Çantadaki bir eşyayı kullanması gereksin. Kullanmayı seçtiği eşya, önceki izlenimimizi biraz değiştirsin.',
  },
  {
    id: 'small-injustice', category: 'character', title: 'Küçük haksızlık', level: 'intermediate', duration: 15,
    prompt: 'Kendini adil biri olarak gören karakter, sıradan bir ikilemde kendine bir ayrıcalık tanısın. Kararı verirken kendi gerekçesi inandırıcı, sonuçları ise başkaları için ölçülebilir olsun.',
    constraints: 'Karaktere ahlak dersi verme. İlk sonuç sahne bitmeden başka birinin davranışında görünsün.',
  },
  {
    id: 'borrowed-coat', category: 'character', title: 'Ödünç palto', level: 'starter', duration: 10,
    prompt: 'Karakterin birinden ödünç aldığı paltoyu geri vermesi gereken günü yaz. Paltoyla ne yapacağına karar verirken birbirine zıt iki arzusu ortaya çıksın.',
    constraints: 'Arzuları isimlendirme. Karakterin seçimi bir eylemle belli olsun.',
  },
  {
    id: 'private-ritual', category: 'character', title: 'Kimse görmezken', level: 'intermediate', duration: 10,
    prompt: 'Karakterin kimse görmezken uyguladığı küçük bir alışkanlığı yaz. Bugün bir ziyaretçi gelişiyle bu alışkanlık yarıda kalsın. Karakterin sakladığı şey, yaptığı hazırlıkların sırasından sezilsin.',
    constraints: 'Geçmişini açıklama. Ziyaretçi girmeden önce alışkanlığın bir adımı değişsin.',
  },
  {
    id: 'old-rule', category: 'character', title: 'Eski bir kuralın bedeli', level: 'advanced', duration: 20,
    prompt: 'Karakterin yıllardır uyduğu bir kuralı iki kritik anda göster. İlkinde işe yarasın, ikinci durumda aynı kuralın bedeli olsun.',
    constraints: 'İki sahneyi birbirine tek bir hareketle bağla. Karakterin ikinci seferde kuralı bozup bozmadığını hareketi tamamlayışından anlayalım.',
  },
  {
    id: 'former-friend', category: 'character', title: 'İki kişinin hatırladığı dost', level: 'advanced', duration: 15,
    prompt: 'Eski bir arkadaşını bekleyen karakteri önce bir yakınının yorumu, ardından karakterin tek başına yaptığı hazırlıkla tanıt. Bu iki yoldan edindiğimiz izlenimler çelişsin.',
    constraints: 'Yakını yalancı veya kötü niyetli gösterme. Hazırlığı tek bir mekânda ve on dakika içinde bitir.',
  },
  {
    id: 'last-ferry', category: 'plot', title: 'Son vapura üç dakika', level: 'starter', duration: 5,
    prompt: 'Bir karakter son vapura yetişmeye çalışıyor. Vapura yetişmekle iskelede karşılaştığı birine yardım etmek arasında seçim yapması gereksin.',
    constraints: 'Süreyi bir kez söyle. Sonraki daralmayı sıranın kısalması, motorun sesi veya kalkış hazırlıklarıyla hissettir.',
  },
  {
    id: 'consequence-chain', category: 'plot', title: 'İyi niyetin üçüncü sonucu', level: 'intermediate', duration: 15,
    prompt: 'Yardım etmek için alınan küçük bir karar üç olaya yol açsın. Son olay, ilk kararın çözmeye çalıştığı sorunu başka biri için daha zor hâle getirsin.',
    constraints: 'Zincirin her halkası bir önceki olayın sonucu olsun. Bir tesadüf, kurtuluş veya ceza ekleme.',
  },
  {
    id: 'visible-seal', category: 'plot', title: 'Mühür açılmadan önce', level: 'intermediate', duration: 10,
    prompt: 'Okur bir paketin yanlış kişiye gittiğini biliyor, paketi götüren karakter ise emin adımlarla ilerliyor. Karakterin yaptığı makul seçimler gerilimi artırarak ilerlesin.',
    constraints: 'Okura yanlışlığı ilk paragrafta göster. Son sahnede paket açılsın, içindekinin kendisi görünmesin.',
  },
  {
    id: 'changed-objective', category: 'plot', title: 'İşe yarayan yenilgi', level: 'advanced', duration: 20,
    prompt: 'Karakter sahneye somut bir hedefle girsin ve bu hedefe ulaşamasın. Başarısızlığın açığa çıkardığı bir bilgi, sahne biterken hedefini değiştirsin.',
    constraints: 'İlk hedeften vazgeçmenin bir bedeli olsun. Yeni hedefi karakter açıklamadan son eylemiyle belli etsin.',
  },
  {
    id: 'planted-tool', category: 'plot', title: 'İşe sonradan yarayan şey', level: 'advanced', duration: 15,
    prompt: 'Başlangıçta ev içindeki küçük bir işi çözen bir araç göster. Daha sonra karakter aracı, ilk kullanıştan öğrenilen bir özelliği sayesinde, bambaşka bir engeli aşmak için kullansın.',
    constraints: 'Aracın ilk kullanımı sahneye gerçekten hizmet etsin. Sonradan gereken özelliği son anda icat etme.',
  },
  {
    id: 'viewpoint', category: 'viewpoint', title: 'İki ayrı bakış', level: 'intermediate', duration: 10, legacyDuration: 7,
    prompt: 'Aynı sahneyi iki karakterin gözünden yaz. İkisi de kendi açısından haklı görünsün.',
    constraints: 'Dışarıdan gözlemlenebilen olayları değiştirme. Her anlatımda diğerinin önemsiz bulduğu bir ayrıntıya ağırlık ver.',
  },
  {
    id: 'limited-witness', category: 'viewpoint', title: 'Duvarın bu tarafı', level: 'starter', duration: 5,
    prompt: 'Arka odadaki bir olayın hemen sonrasını, oraya giremeyen bir tanığın gözünden yaz. Tanık duyduğu ve gördüğü kırıntılarla tutarlı bir sonuç çıkarsın.',
    constraints: 'Tanığın erişemediği iç düşünceleri ve olayları anlatma. Son duyum, vardığı sonucu kuşkulu bıraksın.',
  },
  {
    id: 'unreliable-postcard', category: 'viewpoint', title: 'Kartpostalda yazmayan', level: 'advanced', duration: 15,
    prompt: 'Bir yolculuğun iyi geçtiğini iddia eden bir anlatıcı bir kartpostal yazıyor. Âdetten söylediği bir cümleyle seçtiği somut bir ayrıntı birbirini boşa çıkarsın.',
    constraints: 'Yalancılığı ilan etme. Anlatıcı bir yerde kendini düzeltirken açığa çıkaracağı ayrıntıyı önceden planla.',
  },
  {
    id: 'narrative-distance', category: 'viewpoint', title: 'Kalabalıktan tek nabza', level: 'advanced', duration: 20,
    prompt: 'Kalabalık bir salonda başlayan sahne, yavaş yavaş tek bir kişinin en küçük bedensel duyumuna kadar yaklaşsın. Yakınlaştıkça okurun önemli bulduğu şey de değişsin.',
    constraints: 'Başta kimsenin zihnine girme. Yaklaşmayı en az iki gözlemlenebilir ara ayrıntıyla kur ve sonrasında tek kişide kal.',
  },
  {
    id: 'old-narrator', category: 'viewpoint', title: 'O gün bildiklerim', level: 'intermediate', duration: 15,
    prompt: 'Yıllar önce bir mektubu açmamış bir anlatıcı o anı anımsasın. Genç hâlinin gerekçeleriyle bugünkü yorumunu aynı sahnede ayırt edilebilir kıl.',
    constraints: 'Geriye bakan anlatıcı mektubun içeriğini bilsin. İçeriği açıklamadan, bugünkü bilgisinin cümlelere sızmasına izin ver.',
  },
  {
    id: 'chorus-voice', category: 'viewpoint', title: 'Biz derken kim?', level: 'advanced', duration: 'free',
    prompt: 'Küçük bir mahalle, kapanan bir dükkânın hikâyesini birinci çoğul kişiyle anlatsın. Anlatılanın içinden, mahallenin kendinden saymadığı biri yavaşça seçilsin.',
    constraints: 'Anlatıcıyı “ben”e geçirme. Dışarıda kalan kişinin kendi yorumunu, topluluğun aktardığı bir davranışla duyur.',
  },
  {
    id: 'scarcity-rule', category: 'world', title: 'Bir bardak suyun kuralı', level: 'starter', duration: 10,
    prompt: 'Bir kaynağın kısıtlı olduğu bir yerleşimde alışveriş sahnesi yaz. Ödeme biçimi ve bekleyenlerin tepkileri, bu kaynağa kimin erişebildiğini göstersin.',
    constraints: 'Yasayı anlatma. Bir müşterinin bilmediği görgü kuralını bir başkası hareketiyle düzeltsin.',
  },
  {
    id: 'bridge-border', category: 'world', title: 'Köprünün iki ucu', level: 'intermediate', duration: 15,
    prompt: 'İki yakası aynı dili konuşan bir kentin köprüsünden bir karakter geçir. Geçtiğinde aynı selamın ya da eşyanın yeni bir anlamı olduğunu fark etsin.',
    constraints: 'Her iki yakada bir karşılaşma yaz. Farkı coğrafya dersiyle açıklamak yerine iki kişinin aynı şeye tepkisinde göster.',
  },
  {
    id: 'public-calendar', category: 'world', title: 'Boş bırakılan gün', level: 'intermediate', duration: 15,
    prompt: 'Kendi takviminde adı olmayan bir gün yaşayan toplum düşün. O gün çalışmaya mecbur kalan birinin karşısına çıkan bir engel, takvimin gündelik yaşamı nasıl düzenlediğini açığa çıkarsın.',
    constraints: 'Günün kökenini anlatma. Aynı gelenek bir karakterin işini kolaylaştırsın, diğerininkini zorlaştırsın.',
  },
  {
    id: 'repair-institution', category: 'world', title: 'Tamir sırası', level: 'advanced', duration: 20,
    prompt: 'Her mahallede yalnızca yetkili bir kişinin tamir yapabildiği bir yer düşün. Bir arıza, bu düzenin kime nasıl hizmet ettiğini ve insanların kuralları nasıl esnettiğini ortaya çıkarsın.',
    constraints: 'Dünyanın tarihini verme. Yetkili kişinin kuralı çiğnemek istememesine anlaşılır bir neden bul.',
  },
  {
    id: 'layered-place', category: 'world', title: 'Binanın önceki hayatı', level: 'advanced', duration: 'free',
    prompt: 'Bugün başka amaçla kullanılan bir binayı, orada işini görmeye çalışan iki kişiyle tanıt. Binanın önceki işlevi mekânın düzeninde, bugünkü işlevi hareketlerin sırasından anlaşılsın.',
    constraints: 'Geçmişi bilen ve bilmeyen birer kişi kullan. Yapıya ilişkin bilgileri ikisinin aynı sıkıntıya bulduğu ayrı çözümlerle göster.',
  },
  {
    id: 'sentence-rhythm', category: 'style', title: 'Cümlenin nefesi', level: 'starter', duration: 10,
    prompt: 'Aynı koşu sahnesini iki kısa paragrafta yaz. İlkinde kesik ve kısa cümlelerle, ikincisinde uzayan ve birbirine bağlanan cümlelerle farklı bir okuma temposu oluştur.',
    constraints: 'Olay sırasını değiştirme. Hız, korku veya yorgunluk bildiren sözcüklerden kaçın.',
  },
  {
    id: 'precise-verbs', category: 'style', title: 'Fiilin taşıdığı yük', level: 'starter', duration: 5,
    prompt: 'Birinin devrilmek üzere olan bir masayı tutuşunu üç cümlede yaz. Ardından cümleleri yeniden kurup kullandığın genel fiilleri daha kesin hareketlerle değiştir.',
    constraints: 'İkinci yazımda zarfla kuvvetlendirme yapma. Tutuş yönü ve ağırlık değişimi anlaşılır olsun.',
  },
  {
    id: 'extended-image', category: 'style', title: 'Bir imgeyi taşımak', level: 'intermediate', duration: 15,
    prompt: 'Bir vedayı, sahneye ait tek bir nesnenin biçiminden veya işlevinden doğan imgeyle anlat. Nesneyi farklı anlarda gördüğümüzde imgenin çağrışımı da değişsin.',
    constraints: 'İmgeyi bir kez açık biçimde kur. Daha sonra aynı benzetmeyi tekrarlamadan nesnenin değişen durumuna dön.',
  },
  {
    id: 'intentional-ellipsis', category: 'style', title: 'Eksiltilen cümle', level: 'advanced', duration: 15,
    prompt: 'Birinin yıllardır sakladığı bilgiyi sonunda söylediği bir sahne yaz. Sonra itiraf cümlesini kaldır ve boşluğun çevresindeki iki cümleyi yeniden yazarak itirafın anlaşılmasını sağla.',
    constraints: 'İkinci sürümde itirafı özetleme. Okura yalnızca bir somut iz ve bir tepki ver.',
  },
  {
    id: 'lexical-register', category: 'style', title: 'Bir tutanaktan taşan', level: 'advanced', duration: 20,
    prompt: 'Gündelik bir olayı önce bir kurum tutanağı diliyle başlat. Anlatıcının şahsen tanıdığı biri kayda girince aynı metinde resmî dilin nasıl çözülmeye başladığını yaz.',
    constraints: 'Anlatıcıyı veya belge biçimini değiştirme. Değişimi önce sözcük seçimi, ardından cümle yapısıyla duyur.',
  },
  {
    id: 'misdelivered-letter', category: 'creative', title: 'Yanlış adrese gelen mektup', level: 'starter', duration: 10,
    prompt: 'Bir karakter yanlış adrese gelen bir mektupta kendisiyle ilgili bildiğini sandığı bir ayrıntıya rastlıyor. Mektubun kime gönderildiğini araştırırken tek bir karar almasını yaz.',
    constraints: 'Mektuptan yalnızca bir cümle aktar. Son sahnede karakter mektubun kendisini saklasın ya da başkasına versin.',
  },
  {
    id: 'found-footnote', category: 'creative', title: 'Dipnotun açtığı kapı', level: 'advanced', duration: 'free',
    prompt: 'Sıradan bir kullanım kılavuzu için bir paragraf yaz. Bir dipnot, kılavuzun kimden ya da neyi saklamak için hazırlandığını düşündürsün. Sonra dipnotu okuyan kişinin ilk adımını yaz.',
    constraints: 'Dipnot, ana metindeki iki sözcüğe anlam kazandırsın. Dipnotun yazarıyla okurunu aynı kişi yapma.',
  },
  {
    id: 'constraint-collage', category: 'creative', title: 'Üç parçadan bir haber', level: 'intermediate', duration: 15,
    prompt: 'Bir fatura satırı, bir sesli mesaj ve bir bina ilanı uydur. Görünüşte bağlantısız bu üç parçayı birlikte okuyunca başka türlü anlatılmayan bir olay ortaya çıksın.',
    constraints: 'Parçaların sırasını etkili olacak şekilde seç. Aralarına olayın nasıl geliştiğini açıklayan metin koyma.',
  },
  {
    id: 'counterfactual-object', category: 'creative', title: 'Geriye çalışan saat', level: 'intermediate', duration: 15,
    prompt: 'Bir gündelik eşya yalnızca herkes onu unuttuğunda olağan dışı çalışıyor. Buna ilk tanık olan karakterin karşılaştığı küçük ama somut sorunu yaz.',
    constraints: 'Eşyanın davranışını en az iki olayda aynı kurala bağla. Büyük bir felaket eklemeden sıradan bir yükümlülüğü zorlaştır.',
  },
  {
    id: 'story-in-negative-space', category: 'creative', title: 'Bir sayfanın arka yüzü', level: 'advanced', duration: 20,
    prompt: 'Bir masada kullanılmış bir kâğıt bul. Ön yüzdeki sıradan yazıyı ve arka yüzde belli belirsiz görünen izleri kullanarak, hiç karşılaşmamış iki kişinin hikâyesini birbirine bağla.',
    constraints: 'İki kişinin nesneyle temasını ayrı sahnelerde yaz. Okurun bildiği bağlantıyı karakterlerin ikisi de bilmesin.',
  },
] as const satisfies readonly ExerciseDefinition[];

const originalById: ReadonlyMap<string, ExerciseDefinition> = new Map(originalExercises.map(exercise => [exercise.id, exercise]));
const dailyExercises = originalExercises.map(exercise => {
  const { revision, ...guidance }: ExerciseGuidance & { revision?: Partial<ExerciseBrief> } = originalExerciseGuidance[exercise.id];
  return { ...exercise, ...revision, ...guidance };
});

export const writingExercises: readonly WritingExercise[] = [...dailyExercises, ...additionalWritingExercises];
const exercisesById = new Map(writingExercises.map(exercise => [exercise.id, exercise]));

export const durationLabel = (duration: ExerciseDuration | 3 | 7) => duration === 'free' ? 'Serbest süre' : `${duration} dk`;
export const exerciseScope = (id: string) => ({ kind: 'personal', category: `atelier-${id}` }) as const;
export const exerciseById = (id: string) => exercisesById.get(id);

export function exerciseSessionBrief(exercise: WritingExercise, saved?: { exerciseBrief?: ExerciseBrief; data: { title: string } }): ExerciseBrief {
  if (saved?.exerciseBrief) return saved.exerciseBrief;
  const definition = (saved && originalById.get(exercise.id)) || exercise;
  return { title: saved?.data.title || definition.title, prompt: definition.prompt, constraints: definition.constraints };
}

export function exerciseSessionDuration(exercise: WritingExercise, saved?: { exerciseDuration?: ExerciseDuration | 3 | 7; exerciseTimer?: unknown }) {
  return saved?.exerciseDuration ?? (saved?.exerciseTimer ? exercise.legacyDuration : undefined) ?? exercise.duration;
}

export function filterExercises(category?: ExerciseCategory, level?: ExerciseLevel) {
  return writingExercises.filter(exercise => (!category || category === exercise.category) && (!level || level === exercise.level));
}

export function dailyExercise(date: Date) {
  const day = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000;
  // Keep the established rotation so dates continue resolving to the same exercise IDs.
  const index = (day % dailyExercises.length + dailyExercises.length) % dailyExercises.length;
  return dailyExercises[index]!;
}

export function randomExercise<T extends { id: string }>(pool: readonly T[], excludeId: string, random = Math.random) {
  const others = pool.filter(exercise => exercise.id !== excludeId);
  return others[Math.floor(random() * others.length)];
}
