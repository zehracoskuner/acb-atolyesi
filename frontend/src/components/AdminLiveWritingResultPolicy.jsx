import { useState } from 'react';
import { Link } from 'react-router-dom';
import { liveWritingPath } from '../../../shared/liveWritingEvents.js';
import { adminGet, adminPost } from '../lib/api';
import { groupWorkshopRows, officialWebPath } from '../../../shared/liveWritingPublication.ts';

export default function AdminLiveWritingResultPolicy({ item, reload }) {
  const path = `${liveWritingPath}/${item._id}`;
  const contest = item.organizationKind === 'contest';
  const awardable = contest && !item.contestWithoutTrophy && (item.trophyEnabled || item.criterionAwardsEnabled);
  const version = item.reviewResultVersion;
  const approved = !!version && item.awardApproval?.version === version;
  const published = !!version && item.resultsPublication?.version === version;
  const officiallyPublished = published && item.leaderboardPublication?.version === version;
  const [preview, setPreview] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function run(task) {
    setBusy(true); setError('');
    try { await task(); }
    catch (cause) { setError(cause.message); }
    finally { setBusy(false); }
  }
  return <section className="adm-live-card">
    <h2>Puanlama ve ödüller</h2>
    <p>{item.type === 'scored' ? 'Dört ölçütlü puanlama' : 'Yazılı geri bildirim'} · {item.contestPolicy ? 'Oturum birinciliği' : contest && item.rankingEnabled ? 'Grup sıralaması açık' : 'Sıralama kapalı'}</p>
    <p>{awardable ? `${item.contestPolicy ? 'Birincilik kupası' : `Kupalar ${item.trophyEnabled ? 'açık' : 'kapalı'} · Ölçüt başarıları ${item.criterionAwardsEnabled ? 'açık' : 'kapalı'}`} · ${approved ? 'Güncel ödüller onaylandı' : 'Yönetici onayı gerekir'}` : 'Yarışma ödülleri kapalı.'}</p>
    {contest && <p className="adm-live-meta">
      {version ? `Sonuç sürümü ${version}` : 'Sonuç hesaplaması bekleniyor'} · {published ? 'Kişisel sonuç yayında' : 'Kişisel yayım bekleniyor'} ·
      {published && item.leaderboardPublication?.version === version ? ' Resmî sonuç yayında' : ' Resmî yayım bekleniyor'}
    </p>}
    <p className="adm-live-meta">Yapıcı değerlendirme onayı sürüm {item.constructiveNoticeVersion} · İki alan toplam {Math.min(500, item.settings.feedbackLimit)} karakter</p>
    {awardable && !approved && item.reviewsFinalizedAt && item.resultExtrasEnabled &&
      <form className="adm-live-confirm" onSubmit={event => { event.preventDefault();
        void run(async () => { await adminPost(`${path}/achievements`, { revision: item.revision, reason }); await reload(); });
      }}>
        <label>Ödül onayı gerekçesi<input required maxLength={500} value={reason} onChange={event => setReason(event.target.value)}/></label>
        <button className="adm-btn adm-btn--approve" disabled={busy || !reason.trim()}>Hesaplanan ödülleri onayla</button>
      </form>}
    {(published || (item.contestPolicy && item.reviewsFinalizedAt)) && item.resultExtrasEnabled && (contest || item.beta === false) && <div className="adm-live-confirm">
      <h3>Resmî yayım</h3>
      {officiallyPublished && <p>Güncel sürüm yayımlandı. {contest && <Link to={officialWebPath(item._id)}>Resmî sonuçları aç</Link>}</p>}
        <button className="adm-btn" disabled={busy} onClick={() => void run(async () => setPreview(await adminGet(`${path}/leaderboard`)))}>
          {officiallyPublished ? 'Güncel yayım izinlerini incele' : 'İzinli yayımı önizle'}
        </button>
        {preview && preview.version === version && <>
          {groupWorkshopRows(preview.items.filter(row => row.publishedEntry)).map(([group, rows]) =>
            <section key={group ?? 'texts'} className="adm-live-confirm">
              {group != null && <h4>{item.contestPolicy ? 'Birincilik' : `Grup ${group}`}</h4>}
              {rows.map((row, index) => <details key={index}>
                <summary>{row.rank && `${row.rank}. sıra · `}{row.publishedEntry.text ? row.author?.username ?? 'Anonim yazar' : 'Yayım izni kapalı'}</summary>
                <p style={{ whiteSpace: 'pre-wrap' }}>{row.publishedEntry.text ?? row.publishedEntry.message}</p>
              </details>)}
            </section>)}
          {published && !officiallyPublished && <button className="adm-btn adm-btn--approve" disabled={busy || !(item.contestWithoutTrophy || preview.items.some(row => row.publishedEntry))}
            onClick={() => void run(async () => { await adminPost(`${path}/leaderboard`, { revision: preview.revision }); await reload(); })}>
            Resmî yayımı onayla
          </button>}
        </>}
    </div>}
    {error && <p className="adm-live-error" role="alert">{error}</p>}
  </section>;
}
