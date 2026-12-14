import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { finished, pipeline } from 'node:stream/promises';
import JSZip from 'jszip';
import { criterionTitles } from '../config/liveWritingAchievements.js';
import { LiveWritingArchiveAccess as Access, LiveWritingArchiveLease as Lease } from '../models/LiveWritingAdministration.js';
import User from '../models/User.js';
import { archiveContent, archiveFiles, archiveFilters, archiveRows, archiveSnapshot } from './liveWritingArchiveRows.js';
import { fail } from './liveWritingParticipation.js';
import { requestSession, validWebSession } from './authSession.js';

const metadataName = '00_Arsiv_Bilgileri.json';
const reportName = '01_Etkinlik_Raporu.html';
const guideName = '11_Okuma_Rehberi.txt';
const maxBytes = 32 * 1024 * 1024;
const maxDuration = 35_000;
const labels = {
  capacity: 'Kontenjan · etkinlik ayarındaki toplam yer', applications: 'Başvuru · tekil katılımcı kaydı',
  confirmed: 'Kesin katılım · onay zamanı veya onaylı durum', waitlisted: 'Yedek · güncel yedek durumundaki kayıt',
  attendance: 'Yoklama · kayıtlı yoklama zamanı', writing: 'Yazmaya giriş · kayıtlı aşamaya giriş zamanı',
  validTexts: 'Geçerli teslim · geri çekilmemiş, geçersiz kılınmamış nihai teslim',
  lateTexts: 'Teknik tolerans teslimi · yalnızca technical türü, reddedilen cihaz denemeleri kapsam dışı',
  recoveryLate: 'Geç teslim denemesi · özel kurtarmada late_submission işareti olan hesap sayısı, yalnızca etkinlik toplamı',
  reviewCompletedPeople: 'Değerlendirmeyi tamamlayan kişi · zorunlu atamalarının tamamında gönderim kaydı var',
  missing: 'Eksik değerlendirme · gönderimi olmayan, iptal veya yeniden atama dışındaki atama',
  incompletePeople: 'Eksik katılım · kesin katılımcıda teslim yok veya zorunlu değerlendirme eksik',
  assignments: 'Atama · kayıtlı değerlendirme ilişkisi', complete: 'Tamamlanan atama · gönderim zamanı var',
  extra: 'Ek değerlendirme · ek atama gerekçeli', late: 'Geç geri bildirim · geç gönderim zamanı var',
  invalid: 'Geçersiz değerlendirme · iptal kararı var', insufficient: 'Yetersiz değerlendirmeli metin · kayıtlı sonuçta geçerli sayı eşik altında',
  reports: 'Şikâyet · değerlendirme kayıtlarındaki bildirim sayısı', hidden: 'Gizli geri bildirim · gizleme işareti var',
  corrections: 'Düzeltme · etkinlikte ikinci ve sonraki onaylı sonuç sürümleri',
};

export const escapeArchiveHtml = value => String(value ?? '—').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
export function archiveCsvCell(value) {
  if (value == null) return '""';
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const safe = typeof value === 'string' && /^[\s\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(raw) ? `'${raw}` : raw;
  return `"${safe.replaceAll('"', '""')}"`;
}
const table = (heading, entries) => `<h2>${escapeArchiveHtml(heading)}</h2><dl>${entries.map(([label,value]) =>
  `<dt>${escapeArchiveHtml(label)}</dt><dd>${escapeArchiveHtml(value)}</dd>`).join('')}</dl>`;
function archiveReport(summary, files, filters, createdAt, selected) {
  const h = escapeArchiveHtml;
  const groups = Map.groupBy(files.results, row => row.group);
  const resultSection = selected.includes('results') ? [...groups.entries()].sort(([a],[b]) => a - b).map(([group, rows]) =>
    table(`Grup ${group}`, rows.toSorted((a,b) => (a.rank ?? Infinity) - (b.rank ?? Infinity)).map(row =>
      [row.code, `${row.rank ? `${row.rank}. sıra${row.tied ? ' (eşit)' : ''}` : 'Kesin derece yok'} · ${row.reviewCount} geçerli değerlendirme`]))).join('') : '';
  return `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${h(summary.name)}</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:64rem;margin:2rem auto;padding:0 1rem;color:#24342c;background:#faf9f4}h1,h2{color:#173e32}h2{border-bottom:1px solid #b3c9bc}dd{margin:0 0 .6rem;white-space:pre-wrap;overflow-wrap:anywhere}dt{font-weight:650}</style>
<main><h1>${h(summary.name)} · ${h(summary.eventNumber)}</h1><p>${summary.preliminary ? 'Ön inceleme · kişisel sonuçlar bu sürümde açıklanmadı.' : 'Kesinleşmiş ve açıklanmış sonuç sürümü.'} ${Object.keys(filters).length ? 'Filtreli kapsam.' : 'Etkinlik kapsamı.'}</p>
${table('Etkinlik özeti', [['Tür',summary.type],['Aşama',summary.status],['Planlanan başlangıç',summary.start?.toISOString()],['Gerçek başlangıç',summary.actualStart?.toISOString()],
  ['Egzersiz',summary.exercise.title],['Özgün yönlendirme',summary.exercise.prompt],['Koşullar',summary.exercise.constraints],['Yazma süresi (dk)',summary.writingMinutes],['Değerlendirme süresi (dk)',summary.reviewMinutes],
  ['Yazma uzatması (dk)',summary.writingExtension],['Değerlendirme uzatması (dk)',summary.reviewExtension],['Duraklatma',summary.pauses],['Sonuç sürümü',summary.version],['Arşiv zamanı',createdAt.toISOString()]])}
${table('Katılım ve değerlendirme', Object.entries(labels).map(([key,label]) => [label,summary[key]]))}
${table('Grup büyüklükleri ve ölçüt dağılımı', [['Grup sayısı',summary.groupSizes.length],...summary.groupSizes.map(row => [`Grup ${row.group}`,row.size]),...Object.entries(summary.criterionDistribution).map(([key,counts]) => [criterionTitles[key] ?? key, JSON.stringify(counts)])])}
${resultSection}${selected.includes('awards') ? table('Kupalar ve ölçüt başarıları', files.awards.filter(row => row.valid).map(row => [row.username ?? row.userId,row.title])) : ''}
${table('Yönetim', [['Moderatör vaka kaydı',files.moderation.filter(row => row.caseId).length],['Yönetici geçmişi',files.administration.length],['Teknik kayıt',files.technical.length],['Filtreler',JSON.stringify(filters)]])}
<p>Bu yerel kopya sonraki sonuç düzeltmeleriyle güncellenmez.</p></main></html>`;
}

export function archiveFilename(event, summary) {
  const localDate = event.startsAt && Number.isFinite(+event.startsAt) ? new Intl.DateTimeFormat('en-CA', {
    year: 'numeric', month: '2-digit', day: '2-digit', timeZone: event.timeZone ?? 'UTC',
  }).formatToParts(event.startsAt) : [];
  const date = localDate.length ? ['year','month','day'].map(type => localDate.find(part => part.type === type).value).join('-') : 'tarihsiz';
  const number = Number.isSafeInteger(event.eventNumber) && event.eventNumber > 0 ? String(event.eventNumber).padStart(3, '0') : '000';
  return `Birlikte_Yaziyoruz_${number}_${date}_${summary.preliminary ? 'on_inceleme_' : ''}v${summary.version ?? 0}.zip`;
}

async function buildArchive(event, session, admin, spec, signal) {
  const { categories, filters, type } = spec;
  const { files, summary, identity } = await archiveRows(event, session, filters, admin, signal);
  const at = new Date();
  const zip = new JSZip(), manifest = [];
  let bytes = 0;
  async function add(name, count, produce) {
    const chunks = [], hash = createHash('sha256');
    const append = data => {
      signal.throwIfAborted();
      const chunk = Buffer.from(data, 'utf8');
      bytes += chunk.length;
      if (bytes > maxBytes) throw fail(413, 'Arşiv boyut sınırı aşıldı. Daha dar bir filtre kullanın.');
      hash.update(chunk);
      chunks.push(chunk);
    };
    await produce(append);
    zip.file(name, Readable.from(chunks), { date: at });
    manifest.push({ name, count, bytes: chunks.reduce((sum, chunk) => sum + chunk.length, 0), sha256: hash.digest('hex') });
  }
  await add(reportName, null, append => append(archiveReport(summary, files, filters, at, categories)));
  for (const category of categories) {
    const [name, columns] = archiveFiles[category];
    const rows = files[category];
    await add(name, rows.length, async append => {
      if (columns) {
        append(`\uFEFF${columns.map(archiveCsvCell).join(';')}\r\n`);
        for (const row of rows) append(`${columns.map(column => archiveCsvCell(row[column])).join(';')}\r\n`);
      } else {
        append('[\n');
        let index = 0;
        const item = row => append(`${index++ ? ',\n' : ''}${JSON.stringify(row)}`);
        if (['texts','feedback'].includes(category)) await archiveContent(event, session, category, rows, item, signal);
        else rows.forEach(item);
        append('\n]\n');
      }
    });
  }
  await add(guideName, null, append => append([
    'Canlı Yazı Atölyesi · kimlikli yönetici arşivi', summary.preliminary ? 'Ön inceleme sürümü.' : 'Açıklanmış sonuç sürümü.',
    'HTML çevrimdışı açılır. CSV dosyaları UTF-8 BOM ve noktalı virgül ayırıcı kullanır. Formül benzeri hücrelere kesme işareti eklenir.',
    'Geç bildirim ayrı bir kayıttır. Boş puan alanı kayıtlı sayısal puan olmadığını gösterir. Tamamlanmamış değerlendirme taslakları dışarı aktarılmaz.',
    'SHA-256 alanları, bilgi dosyası hariç açılmış dosya baytlarının özetleridir. Eski yerel kopyalar güncellenmez veya uzaktan silinmez.',
    'Kopyayı yalnızca yetkili kişilerle, kurumun erişim ve saklama kurallarına göre kullanın.',
  ].join('\n')));
  const counts = Object.fromEntries(categories.map(category => [category, files[category].length]));
  zip.file(metadataName, JSON.stringify({ schemaVersion: 1, eventId: String(event._id), createdAt: at, resultVersion: summary.version,
    publishedVersion: summary.publishedVersion, preliminary: summary.preliminary, type, createdBy: identity(admin), filters, counts,
    files: [{ name: metadataName, sha256: null }, ...manifest] }, null, 2), { date: at });
  return { zip, name: archiveFilename(event, summary), summary, count: Object.values(counts).reduce((sum, n) => sum + n, 0) };
}

let activeDownload;
export async function downloadLiveWritingArchive(req, res) {
  const admin = req.user.id, event = req.params.id;
  if (req.query.type === 'full' && Object.keys(req.query).length !== 1) throw fail(400, 'Tam arşiv isteğine filtre veya kategori eklenemez.');
  const { type, categories, filters } = req.query.type === 'full' ? { type: 'full', categories: Object.keys(archiveFiles), filters: {} } : {
    type: 'filtered', categories: typeof req.query.categories === 'string' ? [...new Set(req.query.categories.split(','))] : Object.keys(archiveFiles),
    filters: archiveFilters(Object.fromEntries(Object.entries(req.query).filter(([key]) => !['type','categories'].includes(key)))),
  };
  if (!['full','filtered'].includes(req.query.type) || !categories.length || categories.some(category => !Object.hasOwn(archiveFiles, category))) {
    throw fail(400, 'Geçersiz arşiv kapsamı.');
  }
  await archiveSnapshot(event, admin, filters, () => null);
  const recent = await Access.countDocuments({ admin, action: 'generate', at: { $gte: new Date(Date.now() - 60_000) } }).limit(5);
  if (activeDownload || recent >= 5) {
    res.set('Retry-After', '15');
    throw fail(429, 'Arşiv istek sınırına ulaşıldı. Biraz sonra yeniden deneyin.');
  }
  const lease = { _id: 'live-writing-archive', owner: randomUUID() };
  activeDownload = lease.owner;
  let acquired = false;
  async function release() {
    if (acquired) {
      acquired = false;
      await Lease.deleteOne(lease).catch(() => {});
    }
    if (activeDownload === lease.owner) activeDownload = undefined;
  }
  let generation, transfer, archive;
  const stopped = new AbortController();
  const abort = () => { if (!res.writableFinished) stopped.abort(new Error('connection_closed')); };
  res.once('close', abort);
  const signal = AbortSignal.any([stopped.signal, AbortSignal.timeout(maxDuration)]);
  if (res.destroyed) abort();
  const base = { event, admin, type, categories };
  try {
    const now = new Date();
    try {
      await Lease.updateOne({ _id: lease._id, expiresAt: { $lte: now } },
        { $set: { owner: lease.owner, expiresAt: new Date(+now + maxDuration + 25_000) } }, { upsert: true });
      acquired = true;
    } catch (error) {
      if (error.code !== 11000) throw error;
      res.set('Retry-After', '15');
      throw fail(429, 'Başka bir arşiv oluşturuluyor. Biraz sonra yeniden deneyin.');
    }
    generation = await Access.create({ ...base, at: new Date(), action: 'generate', status: 'started' });
    archive = await archiveSnapshot(event, admin, filters, (row, session) =>
      buildArchive(row, session, admin, { type, categories, filters }, signal));
    const record = { version: archive.summary.version, count: archive.count };
    await generation.updateOne({ $set: { ...record, status: 'completed', finishedAt: new Date() } });
    transfer = await Access.create({ ...base, ...record, at: new Date(), action: 'download', status: 'started' });
    await archiveSnapshot(event, admin, filters, () => null);
    const credential = requestSession(req);
    const account = await User.findById(admin).select('_id accountType role +sifreHash').lean();
    if (!credential || !account || !await validWebSession(credential.claims, account)) throw fail(401, 'İndirme oturumu sona erdi.');
    if (account.role !== 'admin') throw fail(403, 'Arşiv indirme yetkisi kaldırılmış.');
    signal.throwIfAborted();
    res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${archive.name}"`,
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    await pipeline(archive.zip.generateNodeStream({ streamFiles: true, compression: 'DEFLATE', compressionOptions: { level: 3 } }),
      res, { signal, end: false });
    // Compression and backpressured writes have drained. Release the resource
    // slot before EOF so a new request after a complete ZIP can start immediately.
    await release();
    signal.throwIfAborted();
    res.end();
    await finished(res, { cleanup: true, signal });
    await transfer.updateOne({ $set: { status: 'completed', finishedAt: new Date() } });
  } catch (error) {
    const record = transfer ?? generation;
    if (record) {
      const failure = stopped.signal.aborted ? 'cancelled' : signal.aborted ? 'timeout' : error.status ? `http_${error.status}` : 'operation_failed';
      await record.updateOne({ $set: { status: failure === 'cancelled' ? 'cancelled' : 'failed', failure, finishedAt: new Date() } }).catch(() => {});
    }
    if (!res.headersSent && !res.destroyed) throw error.status ? error : fail(503, 'Arşiv oluşturulamadı. Yeniden deneyebilirsiniz.');
    if (!res.writableFinished && !res.destroyed) res.destroy();
  } finally {
    res.off('close', abort);
    await release();
  }
}
