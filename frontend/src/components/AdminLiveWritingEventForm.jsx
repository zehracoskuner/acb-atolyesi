import { useRef, useState } from 'react';
import { liveScheduleFields as scheduleFields, localEventTime, workshopRevealOptions } from '../../../shared/liveWritingAdmin';
import { constructiveReviewNotice, defaultWorkshopWelcome, meetupPilotDefaults, workshopOrganizations } from '../../../shared/liveWritingOrganization.js';
import { confirmWorkshopDates } from '../lib/workshopDateConfirmation';
import AdminLiveWritingExercise, { LiveWritingExercisePreview } from './AdminLiveWritingExercise';

export function ScoringFields({ scoring }) {
  if (!scoring) return null;
  return <div className="adm-live-scoring">
    <h4>Puanlama ölçütleri</h4>
    <p>Her ölçüt {scoring.minScore}–{scoring.maxScore} puan · Toplam {scoring.minTotal}–{scoring.maxTotal} puan · Sürüm {scoring.version}</p>
    <ol>{scoring.criteria.map(criterion => <li key={criterion.id}>{criterion.label}</li>)}</ol>
  </div>;
}

function initialValues(catalog, item) {
  const timeZone = item?.timeZone || catalog.defaultTimeZone;
  return {
    name: item?.name || workshopOrganizations.meetup.name, shortDescription: item?.shortDescription || '', description: item?.description || '',
    welcomeMessage: item?.welcomeMessage ?? defaultWorkshopWelcome,
    type: item?.type || 'unscored', timeZone, publicCategory: item?.publicCategory || '', publicLevel: item?.publicLevel || '',
    ...Object.fromEntries(Object.keys(scheduleFields).map(key => [key, localEventTime(item?.[key], timeZone)])),
    settings: {
      ...Object.fromEntries(Object.entries(catalog.numberSettings).map(([key, field]) => [key, field.default])),
      ...Object.fromEntries(Object.keys(catalog.booleanSettings).map(key => [key, true])),
      ...(!item && meetupPilotDefaults),
      ...item?.settings,
    },
    reason: '',
  };
}

export default function AdminLiveWritingEventForm({ catalog, item, source, datesOnly, save, close, reload }) {
  const automaticFlow = item ? item.automaticFlow === true : !source;
  const [advanced, setAdvanced] = useState(false);
  const [form, setForm] = useState(() => ({ ...initialValues(catalog, item || source),
    ...(source && Object.fromEntries(Object.keys(scheduleFields).map(key => [key, '']))) }));
  const [exercise, setExercise] = useState((item || source)?.exercise);
  const [randomizeExercise, setRandomizeExercise] = useState(false);
  const [kind, setKind] = useState(() => (item || source) ? (item || source).organizationKind : 'meetup');
  const tournament = kind === 'contest' && catalog.tournament && (!(item || source) || (item || source).contestPolicy);
  const [contestSettings,setContestSettings] = useState(() => (item || source)?.contestSettings ??
    Object.fromEntries(Object.entries(catalog.tournament?.limits ?? {}).map(([key,field]) => [key,field.default])));
  const [prizes, setPrizes] = useState(() => Object.fromEntries(['rankingEnabled','trophyEnabled','criterionAwardsEnabled']
    .map(key => [key, (item || source)?.[key] ?? true])));
  const [custom, setCustom] = useState(() => exercise?.id === 'custom' ? { title: exercise.title, prompt: exercise.prompt,
    constraints: exercise.constraints, hint: exercise.hint, gain: exercise.gain } : null);
  const originalReveal = (item || source)?.exerciseReveal;
  const [reveal, setReveal] = useState(originalReveal?.mode === 'offset' ? String(originalReveal.minutes) : originalReveal?.mode ?? 'start');
  const [revealAt, setRevealAt] = useState(originalReveal?.at ?? '');
  const [picker, setPicker] = useState(false);
  const [requestId] = useState(() => item ? null : crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const saving = useRef(false);
  const set = key => event => setForm(current => ({ ...current, [key]: event.target.value }));
  const setSetting = key => event => {
    const { type, value, checked } = event.target;
    setForm(current => ({ ...current, settings: { ...current.settings, [key]: type === 'checkbox' ? checked : value } }));
  };
  const scored = form.type === 'scored';
  const policyLocked = !!(kind && (item?.announcedAt || item?.parentEvent));
  const exerciseLocked = !!item?.exerciseRevealedAt;
  const canEditSchedule = !item || item.status === 'draft';
  const settings = Object.entries(catalog.numberSettings).filter(([key, field]) => (scored || !field.scoredOnly) &&
    !(kind === 'meetup' && ['targetReviews','minRankingReviews'].includes(key)) &&
    !(tournament && ['targetReviews','minRankingReviews','groupCapacity'].includes(key)));
  const capacityWarning = form.settings.totalCapacity < Math.max(catalog.recommendedAttendance, form.settings.recommendedMinimumParticipants);

  async function submit(event) {
    event.preventDefault();
    if (saving.current) return;
    if (!exercise && !kind) { setError({ message: 'Etkinlik için bir egzersiz seçin.' }); return; }
    if (item && canEditSchedule && !confirmWorkshopDates(item, form)) return;
    saving.current = true;
    setBusy(true);
    setError(null);
    try {
      await save({ ...form, ...(automaticFlow && { automaticFlow: true, ...(randomizeExercise && { randomizeExercise: true }) }), exerciseId: exercise?.id,
        ...(tournament && { contestSettings:Object.fromEntries(Object.entries(contestSettings).map(([key,value]) => [key,Number(value)])) }),
        ...(kind && { organizationKind: kind,
          ...(kind === 'contest' && { ...prizes, trophyEnabled: prizes.rankingEnabled && prizes.trophyEnabled }),
          ...(custom && { customExercise: custom }),
          exerciseReveal: reveal === 'scheduled' ? { mode: reveal, at: revealAt } :
            ['start','manual'].includes(reveal) ? { mode: reveal } : { mode: 'offset', minutes: Number(reveal) } }),
        settings: { ...form.settings, ...Object.fromEntries(settings.map(([key]) => [key, Number(form.settings[key])])) },
        ...(item ? { revision: item.revision } : { requestId }),
      });
    } catch (error) { setError(error); }
    finally { saving.current = false; setBusy(false); }
  }

  return <form className="adm-live-form" onSubmit={submit}>
    <fieldset disabled={busy} className="adm-live-form-body">
      {!datesOnly && <section className="adm-live-card">
        <h2>{source ? 'Yedekler için yeni etkinlik' : item ? 'Etkinliği düzenle' : 'Etkinlik oluştur'}</h2>
        <div className="adm-live-grid">
          <label>Etkinlik adı<input required maxLength={120} readOnly={!!item?.parentEvent} value={form.name} onChange={set('name')} /></label>
          {kind && <label>Organizasyon türü<select value={kind} disabled={!!(item || source)} onChange={event => {
            const next = event.target.value;
            setForm(current => ({ ...current, name: current.name === workshopOrganizations[kind].name ? workshopOrganizations[next].name : current.name,
              type: next === 'contest' ? 'scored' : 'unscored', settings:{ ...current.settings,
                ...Object.fromEntries(Object.keys(meetupPilotDefaults).map(key => [key, next === 'meetup' ? meetupPilotDefaults[key] : catalog.numberSettings[key].default])) } }));
            setKind(next);
          }}>{Object.entries(workshopOrganizations).map(([value, option]) => <option key={value} value={value}>{option.label}</option>)}</select></label>}
          {(!automaticFlow || advanced) && <><label>Puanlama<select value={form.type} disabled={kind === 'contest' || policyLocked} onChange={set('type')}>
            {Object.entries(catalog.eventTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select></label>
          {kind === 'meetup' && <p>Sıralama ve yarışma ödülleri kapalıdır.</p>}
          {kind === 'contest' && !tournament && Object.entries({ rankingEnabled: 'Grup sıralaması', trophyEnabled: 'Kupalar',
            criterionAwardsEnabled: 'Ölçüt başarıları' }).map(([key,label]) => <label key={key} className="adm-live-check">
            <input type="checkbox" checked={prizes[key] && (key !== 'trophyEnabled' || prizes.rankingEnabled)}
              disabled={policyLocked || (key === 'trophyEnabled' && !prizes.rankingEnabled)}
              onChange={event => setPrizes(current => ({ ...current, [key]: event.target.checked }))}/> {label}</label>)}
          <label className="adm-live-wide">Kısa açıklama<textarea aria-label="Kısa açıklama" required={!automaticFlow} rows={2} maxLength={300} value={form.shortDescription} onChange={set('shortDescription')} /></label>
          <label className="adm-live-wide">Ayrıntılı açıklama (isteğe bağlı)<textarea aria-label="Ayrıntılı açıklama (isteğe bağlı)" rows={3} maxLength={5000} value={form.description} onChange={set('description')} /></label>
          {kind === 'meetup' && <label className="adm-live-wide">Bekleme odası karşılama mesajı
            <textarea required rows={7} maxLength={2500} value={form.welcomeMessage} onChange={set('welcomeMessage')}/>
          </label>}
          {[['publicCategory', 'Duyurudaki genel kategori', catalog.categories], ['publicLevel', 'Duyurudaki zorluk', catalog.levels]].map(([key, label, values]) =>
            <label key={key}>{label}<select value={form[key]} onChange={set(key)}>
              <option value="">Paylaşma</option>{Object.entries(values).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
            </select></label>)}</>}
        </div>
      </section>}
      <section className="adm-live-card">
        <h2>{datesOnly ? 'Tarihleri düzenle' : 'Etkinlik takvimi'}</h2>
        <div className="adm-live-grid adm-live-grid--four">
          {Object.entries(automaticFlow ? { startsAt: scheduleFields.startsAt } : scheduleFields).map(([key, label]) => <label key={key}>{label}
            <input required readOnly={!canEditSchedule} type="datetime-local" value={form[key]} onChange={set(key)} />
          </label>)}
          <label>Saat dilimi<input required readOnly={!canEditSchedule} maxLength={80} list="adm-live-zones" value={form.timeZone} onChange={set('timeZone')} /></label>
          <datalist id="adm-live-zones">
            <option value={catalog.defaultTimeZone} /><option value="UTC" />
            {(Intl.supportedValuesOf?.('timeZone') || []).filter(zone => zone !== catalog.defaultTimeZone).map(zone => <option key={zone} value={zone} />)}
          </datalist>
        </div>
        {automaticFlow && <p className="adm-live-meta">Bekleme odası 5 dakika önce açılır. Başvurular başlangıca 1 dakika kala kapanır.</p>}
        {!canEditSchedule && <p className="adm-live-meta">Yeni tarih seçmek için etkinlik ayrıntılarında Tarihleri düzenle’yi aç.</p>}
      </section>
      {automaticFlow && !datesOnly && <button type="button" className="adm-btn" aria-expanded={advanced} onClick={() => setAdvanced(value => !value)}>
        {advanced ? 'Ek ayarları gizle' : 'Ek ayarlar'}
      </button>}
      {!datesOnly && (!automaticFlow || advanced) && <><section className="adm-live-card">
        <header className="adm-live-heading">
          <h2>Etkinlik egzersizi</h2>
          {!picker && <button type="button" className="adm-btn" disabled={exerciseLocked} onClick={() => setPicker(true)}>{exercise ? 'Egzersizi değiştir' : 'Katalogdan egzersiz seç'}</button>}
        </header>
        {picker ? <AdminLiveWritingExercise catalog={catalog} selected={exercise?.id} close={() => setPicker(false)}
          choose={next => { setCustom(null); setRandomizeExercise(false); setExercise(next.id === item?.exercise?.id ? item.exercise : next); setPicker(false); }} />
          : exercise && !custom ? <LiveWritingExercisePreview catalog={catalog} exercise={exercise} /> : null}
        {kind && <>
          <div className="adm-btn-row">
            <button type="button" className="adm-btn" disabled={exerciseLocked} onClick={() => { setPicker(false); setExercise(null); setRandomizeExercise(false); setCustom({title:'',prompt:''}); }}>Özel egzersiz yaz</button>
            <button type="button" className="adm-btn" disabled={exerciseLocked} onClick={() => { setPicker(false); setExercise(null); setCustom(null); setRandomizeExercise(automaticFlow); }}>{automaticFlow ? 'Sistem seçsin' : 'Sonra seç'}</button>
          </div>
          {automaticFlow && !exercise && !custom && <p className="adm-live-meta">Sistem katalogdan bir egzersiz seçecek.</p>}
          {custom && <div className="adm-live-grid">{Object.entries({ title:'Başlık', prompt:'Yazma yönlendirmesi', constraints:'Yazım kuralları', hint:'İpucu' })
            .map(([key,label]) => <label key={key}>{label}<textarea rows={2} required={key === 'title' || key === 'prompt'} readOnly={exerciseLocked}
              value={custom[key] ?? ''} onChange={event => setCustom(current => ({ ...current, [key]:event.target.value }))}/></label>)}</div>}
          {!automaticFlow && <label>Egzersizin açıklanma zamanı<select value={reveal} disabled={exerciseLocked} onChange={event => setReveal(event.target.value)}>
            {Object.entries(workshopRevealOptions).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
          {!automaticFlow && reveal === 'scheduled' && <label>Açıklama zamanı (saat dilimi ofsetiyle)<input required readOnly={exerciseLocked} value={revealAt}
            placeholder="2027-01-20T19:55:00+03:00" onChange={event => setRevealAt(event.target.value)}/></label>}
          <p className="adm-live-meta">Erken açıklanan egzersiz sonraki oturumlar için de öğrenilebilir. Gerekirse oturumlara ayrı egzersiz seçin.</p>
        </>}
      </section>
      <section className="adm-live-card">
        <h2>Etkinlik ayarları</h2>
        <div className="adm-live-grid adm-live-grid--four">
          {settings.map(([key, field]) => <label key={key}>{field.label}
            <input required readOnly={!canEditSchedule && key === 'totalCapacity'} type="number" min={field.min} max={tournament && key === 'totalCapacity' ? catalog.tournament.capacity : field.max} step={1} value={form.settings[key]} onChange={setSetting(key)} />
          </label>)}
        </div>
        <p className="adm-live-meta">{catalog.initialTotalCapacity} kişilik üst sınır, ilk yapılandırma değeridir. Üretim kapasitesi yük testleriyle belirlenecek.</p>
        <p className={capacityWarning ? 'adm-live-warning' : 'adm-live-meta'}>En az {catalog.recommendedAttendance} katılımcı önerilir. Daha küçük bir etkinlik planlayabilirsiniz.</p>
        <div className="adm-live-grid adm-live-checks">
          {Object.entries(catalog.booleanSettings).map(([key, label]) => <label className="adm-live-check" key={key}>
            <input type="checkbox" checked={form.settings[key]} onChange={setSetting(key)} /> {label}
          </label>)}
        </div>
        <p className="adm-live-meta">{automaticFlow ? 'Kişisel sonuçlar değerlendirme bittiğinde açılır.' : 'Değerlendirmeler anonim yapılır. Sonuçlar yönetici onayıyla yayımlanır.'}</p>
        {tournament && Object.entries({ communityDays:'Topluluk turu (gün)', minimum:'Asgari farklı değerlendirici', ideal:'İdeal farklı değerlendirici hedefi' }).map(([key,label]) =>
          <label key={key}>{label}<input required type="number" min={catalog.tournament.limits[key].min} max={catalog.tournament.limits[key].max}
            readOnly={policyLocked} value={contestSettings[key]} onChange={event => setContestSettings(current => ({ ...current,[key]:event.target.value }))}/></label>)}
        {kind && <p className="adm-live-meta">İki geri bildirim alanı toplam en fazla {Math.min(500, Number(form.settings.feedbackLimit))} karakter. Yapıcı değerlendirme onayı sürüm {constructiveReviewNotice.version}.</p>}
        {scored && <ScoringFields scoring={item?.scoring || catalog.scoring} />}
      </section></>}
      {item && !automaticFlow && <label className="adm-live-reason">Değişiklik gerekçesi{canEditSchedule ? ' (isteğe bağlı)' : ''}<textarea required={!canEditSchedule} maxLength={500} rows={2} value={form.reason} onChange={set('reason')} /></label>}
    </fieldset>
    {error && <div className="adm-live-error" role="alert">
      {error.message} {error.status === 409 && item && <button type="button" className="adm-btn" onClick={reload}>Etkinliği yenile</button>}
    </div>}
    <footer className="adm-live-actions">
      <button type="button" disabled={busy} className="adm-btn" onClick={close}>Vazgeç</button>
      <button type="submit" disabled={busy} className="adm-btn adm-btn--approve">{busy ? 'Kaydediliyor…' : datesOnly ? 'Tarihleri kaydet' : item ? 'Değişiklikleri kaydet' : automaticFlow ? 'Planla ve duyur' : 'Taslağı kaydet'}</button>
    </footer>
  </form>;
}
