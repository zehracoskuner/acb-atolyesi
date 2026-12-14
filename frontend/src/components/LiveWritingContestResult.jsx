import { useState } from 'react';
import { Award, ChevronDown, Trophy } from 'lucide-react';
import { Link } from 'react-router-dom';
import { competitionAwardStatus, placementTitle, trophyLabel } from '../../../shared/liveWritingPersonalResult.ts';
import { officialWebPath } from '../../../shared/liveWritingPublication.ts';

export function ContestTrophy({ trophy, title }) {
  return <div className={`result-trophy result-trophy--${trophy}`}>
    <Trophy aria-hidden="true" size={27}/>
    <div><strong>{title}</strong><p className="result-meta">{trophyLabel[trophy]}</p></div>
  </div>;
}

export function ContestCelebration({ competition }) {
  if (!competition?.awards.length) return null;
  const trophies = competition.awards.filter(row => row.trophy);
  const criteria = competition.awards.filter(row => row.criterion);
  return <section className="result-sheet result-celebration">
    <h2>Yarışmadaki başarıların</h2>
    {trophies.map(row => <ContestTrophy key={row.id} trophy={row.trophy} title={row.title}/>)}
    {trophies.length > 0 && placementTitle(competition) && <p className="result-meta">{placementTitle(competition)}</p>}
    {criteria.length > 0 && <ul className="result-criteria">
      {criteria.map(row => <li key={row.id}><Award aria-hidden="true" size={18}/>{row.title}</li>)}
    </ul>}
  </section>;
}

export function ContestPublication({ competition, id, api, allowed, refresh }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function withdraw() {
    if (busy || !allowed()) return;
    setBusy(true); setError('');
    try { await api.withdrawPublication(); if (allowed()) refresh(); }
    catch (failure) { if (allowed()) setError(failure.message); }
    finally { setBusy(false); }
  }
  return <section className="result-sheet result-contest-status">
    <h2>Yarışma sonucu</h2>
    <p>{competitionAwardStatus[competition.awardState]}</p>
    {competition.publicPublished && <Link to={officialWebPath(id)}>Resmî yarışma sonuçlarını aç</Link>}
    {competition.awardsChanged && <p className="result-meta">Önceki sürümdeki bazı başarılar güncel sonuçta geçerliliğini yitirdi.</p>}
    <details><summary>Resmî yayım <ChevronDown size={16} aria-hidden="true"/></summary>
      <p>{competition.publicPublished ? 'Herkese açık yarışma sonuçları yayımlandı.' : 'Güncel resmî sonuç yayımı bekleniyor.'}</p>
      <p className="result-meta">{competition.publicationAllowed ? 'Metnin için resmî yayım iznin açık.' : 'Metnin için resmî yayım iznin kapalı.'}</p>
      {competition.publicationAllowed && <button disabled={busy} onClick={() => void withdraw()}>Resmî metin yayım iznimi geri çek</button>}
      {error && <p role="alert">{error}</p>}
    </details>
  </section>;
}

export function ContestProfilePreferences({ result, api, allowed, refresh }) {
  const { competition } = result;
  const [acknowledged, setAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!competition?.awards.length || competition.maxPinned == null) return null;
  const textAward = competition.awards.find(award => award.preferences.shareText) ?? competition.awards.find(award => award.trophy) ?? competition.awards[0];
  const sharingText = competition.awards.some(award => award.preferences.shareText);
  async function update(award, key, next) {
    if (busy || !allowed()) return;
    setBusy(true); setMessage('');
    try {
      await api.updateAward(award.id, result.version, { [key]: next }, acknowledged);
      if (allowed()) { setMessage('Profil tercihin kaydedildi.'); refresh(); }
    } catch (error) {
      if (allowed()) { setMessage(error.message); if ([404, 409].includes(error.status)) refresh(); }
    } finally { setBusy(false); }
  }
  return <section className="result-sheet result-contest-profile"><details>
    <summary>Profilinde neler görünsün? <ChevronDown size={16} aria-hidden="true"/></summary>
    <p className="result-meta">{competition.anonymous ? competition.identityLinkNotice : 'Buradaki tercihler profilindeki görünürlüğü yönetir.'}</p>
    <label className="result-checkbox">
      <input type="checkbox" checked={acknowledged} onChange={event => setAcknowledged(event.target.checked)}/>
      Profilde yayımlamayı onaylıyorum
    </label>
    <label className="result-checkbox"><input type="checkbox" checked={sharingText} disabled={busy || (!acknowledged && !sharingText)}
      onChange={event => void update(textAward, 'shareText', event.target.checked)}/>Yarışmada yazdığım metin profilimde görünsün</label>
    {competition.awards.map(award => <fieldset key={award.id} disabled={busy}>
      <legend>{award.title}</legend>
      {[
        ['showAward', award.trophy ? 'Kupam profilimde görünsün' : 'Başarım profilimde görünsün', !acknowledged],
        ['pinned', award.trophy ? 'Kupamı profilimde öne çıkar' : 'Başarımı profilimde öne çıkar', !award.preferences.showAward],
      ].map(([key, label, cannotEnable]) => <label key={key} className="result-checkbox">
        <input type="checkbox" checked={award.preferences[key]} disabled={cannotEnable && !award.preferences[key]}
          onChange={event => void update(award, key, event.target.checked)}/>{label}
      </label>)}
    </fieldset>)}
    <p className="result-meta">Profilinde en fazla {competition.maxPinned} görünür başarıyı öne çıkarabilirsin.</p>
    {message && <p role="status">{message}</p>}
  </details></section>;
}
