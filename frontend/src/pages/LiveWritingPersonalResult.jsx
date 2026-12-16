import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { livePersonalResult } from '../lib/liveWriting';
import { getSession, useSession } from '../lib/session';
import { ResultLayout, ResultIdentity, ResultManuscript, ResultFeedback, ResultScores, ResultBetaFeedback,
  ResultStatistics } from '../components/LiveWritingResult';
import { createResultLoader, resultRefreshMs, resultWaitingCopy } from '../../../shared/liveWritingPersonalResult.ts';
import { ContestCelebration, ContestProfilePreferences, ContestPublication } from '../components/LiveWritingContestResult';
import { workshopWebPath } from '../../../shared/liveWritingLobby.ts';
import LiveWritingResultAppearance from '../components/LiveWritingResultAppearance';
import LiveWritingExport from '../components/LiveWritingExport';
import '../styles/LiveWritingPersonalResult.css';

export default function LiveWritingPersonalResult() {
  const { id } = useParams();
  const { user, status } = useSession();
  return id && user && status === 'authenticated'
    ? <PersonalResult key={`${user._id}:${id}`} account={user._id} id={id}/>
    : <ResultLayout><p role="status">Oturum doğrulanıyor…</p></ResultLayout>;
}

function PersonalResult({ account, id }) {
  const navigate = useNavigate();
  const [load, setLoad] = useState({ loading: true });
  const retry = useRef(() => {});
  const mounted = useRef(false);
  const api = useMemo(() => livePersonalResult(id), [id]);
  const allowed = () => mounted.current && getSession().status === 'authenticated' && getSession().user?._id === account && !document.hidden;
  useEffect(() => {
    mounted.current = true;
    const loader = createResultLoader(api.read, id,
      () => getSession().status === 'authenticated' && getSession().user?._id === account && !document.hidden, setLoad);
    const wake = () => { if (document.hidden) loader.clear(); else void loader.refresh(); };
    const restore = event => { if (event.persisted) { loader.clear(); wake(); } };
    retry.current = () => void loader.refresh(true);
    wake();
    const timer = window.setInterval(wake, resultRefreshMs);
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('focus', wake);
    window.addEventListener('online', wake);
    window.addEventListener('pageshow', restore);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('focus', wake);
      window.removeEventListener('online', wake);
      window.removeEventListener('pageshow', restore);
      loader.dispose();
    };
  }, [account, api, id]);
  const result = load.result;
  const waiting = result && result.state !== 'ready' && resultWaitingCopy(result);
  const refresh = () => retry.current();
  const navigation = <nav aria-label="Atölye">
    <Link to={workshopWebPath(id)}>{result?.event.organizationKind === 'contest' ? '← Yarışmaya dön' : '← Buluşmaya dön'}</Link>
  </nav>;
  return <LiveWritingResultAppearance account={account} event={result?.state === 'ready' ? result.event : null} navigation={navigation}>
    {themeId => <>
      {load.loading && <p role="status">Kişisel sonuç doğrulanıyor…</p>}
      {load.error && <section className="result-sheet" role="alert"><h1>Kişisel sonuç</h1>
        <p>{load.error}</p><button onClick={() => retry.current()}>Yeniden dene</button>
      </section>}
      {result && <ResultIdentity result={result}/>}
      {waiting && <section className="result-sheet">
        <h2>{waiting[0]}</h2><p>{waiting[1]}</p>
        {result.hasRecovery && <Link to={`${workshopWebPath(id)}/yaz`}>Kişisel kurtarma kopyalarını aç</Link>}
        {result.state === 'without_results' && <Link to={`${workshopWebPath(id)}/arsiv`}>Çalışmamı ve geri bildirimleri aç</Link>}
        {['reviewing', 'preparing', 'awaiting_approval'].includes(result.state) &&
          <button onClick={() => retry.current()}>Durumu yenile</button>}
      </section>}
      <div className="result-grid" hidden={result?.state !== 'ready'}>
        {result?.state === 'ready' && <div key={result.version} className="result-main">
          <ContestCelebration competition={result.competition}/>
          <ResultManuscript result={result} api={api} allowed={allowed}
            openNote={noteId => navigate(`/notes?note=${encodeURIComponent(noteId)}`)}/>
          <ResultFeedback result={result} api={api} allowed={allowed} refresh={() => retry.current()}/>
          <ResultScores result={result}/>
        </div>}
        <aside className="result-side" aria-label={result?.event.organizationKind === 'contest' ? 'Yarışma özeti ve işlemler' : 'Buluşma özeti ve işlemler'}>
          {result?.state === 'ready' && <ResultStatistics result={result}/>}
          <LiveWritingExport result={result?.state === 'ready' ? result : undefined} pageThemeId={themeId} api={api} allowed={allowed} refresh={refresh}/>
          {result?.state === 'ready' && result.competition && <>
            <ContestPublication competition={result.competition} id={id} api={api} allowed={allowed} refresh={refresh}/>
            <ContestProfilePreferences result={result} api={api} allowed={allowed} refresh={refresh}/>
          </>}
          {result?.state === 'ready' && result.event.beta && <ResultBetaFeedback result={result} api={api} allowed={allowed}/>}
        </aside>
      </div>
    </>}
  </LiveWritingResultAppearance>;
}
