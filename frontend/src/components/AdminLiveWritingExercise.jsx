import { useState } from 'react';
import { Check, Shuffle } from 'lucide-react';
import { filterLiveExercises } from '../../../shared/liveWritingAdmin';
import { durationLabel, randomExercise } from '../../../shared/writingExercises';

export function LiveWritingExercisePreview({ exercise, catalog }) {
  return <div className="adm-live-preview">
    <header>
      <h3>{exercise.title}</h3>
      <p>{exercise.id === 'custom' ? 'Özel egzersiz' :
        `${catalog.categories[exercise.category]} · ${catalog.levels[exercise.level]} · ${durationLabel(exercise.duration)}`}</p>
    </header>
    <dl className="adm-live-guide">
      <div><dt>Ana yönlendirme</dt><dd>{exercise.prompt}</dd></div>
      <div><dt>Yazım kuralları</dt><dd>{exercise.constraints}</dd></div>
      <div><dt>Kazanım</dt><dd>{exercise.gain}</dd></div>
      <div><dt>İpucu</dt><dd>{exercise.hint}</dd></div>
      <div><dt>Örnek fikirler</dt><dd><ol>{exercise.examples.slice(0, 3).map(example => <li key={example}>{example}</li>)}</ol></dd></div>
    </dl>
  </div>;
}

export default function AdminLiveWritingExercise({ catalog, selected, choose, close }) {
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [level, setLevel] = useState('');
  const [duration, setDuration] = useState('');
  const [recommended, setRecommended] = useState(false);
  const [candidate, setCandidate] = useState(null);
  const pool = filterLiveExercises(catalog.items, { query: title, category, level, duration, recommended });
  const preview = pool.find(exercise => exercise.id === candidate);
  const hasAnother = pool.some(exercise => exercise.id !== candidate);

  const filter = setter => event => {
    setter(event.target.type === 'checkbox' ? event.target.checked : event.target.value);
    setCandidate(null);
  };

  return <section className="adm-live-picker" aria-labelledby="adm-live-picker-title">
    <header className="adm-live-heading">
      <h3 id="adm-live-picker-title">Egzersiz kataloğu</h3>
      <button type="button" className="adm-btn" onClick={close}>Kataloğu kapat</button>
    </header>
    <div className="adm-live-grid adm-live-filters">
      <label>Egzersiz adı<input type="search" value={title} onChange={filter(setTitle)} placeholder="Egzersiz ara" /></label>
      <label>Kategori<select value={category} onChange={filter(setCategory)}>
        <option value="">Tüm kategoriler</option>
        {Object.entries(catalog.categories).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Zorluk<select value={level} onChange={filter(setLevel)}>
        <option value="">Tüm seviyeler</option>
        {Object.entries(catalog.levels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select></label>
      <label>Önerilen süre<select value={duration} onChange={filter(setDuration)}>
        <option value="">Tüm süreler</option>
        {catalog.durations.map(value => <option key={value} value={value}>{durationLabel(value)}</option>)}
      </select></label>
    </div>
    <div className="adm-live-heading adm-live-picker-tools">
      <label className="adm-live-check"><input type="checkbox" checked={recommended} onChange={filter(setRecommended)} /> Canlı etkinliğe önerilenler</label>
      <button type="button" className="adm-btn" disabled={!hasAnother} onClick={() => setCandidate(randomExercise(pool, candidate).id)}>
        <Shuffle size={14} aria-hidden="true" /> {preview ? 'Başka bir egzersiz getir' : 'Rastgele egzersiz getir'}
      </button>
    </div>
    <p className="adm-live-meta" role="status">{pool.length} egzersiz</p>
    <div className="adm-live-picker-content">
      <ul className="adm-live-exercises" aria-label="Katalog sonuçları">
        {pool.map(exercise => <li key={exercise.id}>
          <button type="button" aria-pressed={candidate === exercise.id} onClick={() => setCandidate(exercise.id)}>
            <strong>{exercise.title}{selected === exercise.id && <Check size={14} aria-label="Etkinlikte seçili" />}</strong>
            <span>{catalog.categories[exercise.category]} · {durationLabel(exercise.duration)}</span>
          </button>
        </li>)}
        {!pool.length && <li className="adm-empty">Bu filtrelere uyan egzersiz bulunamadı.</li>}
      </ul>
      {preview ? <div className="adm-live-candidate">
        <LiveWritingExercisePreview exercise={preview} catalog={catalog} />
        <div className="adm-btn-row">
          <button type="button" className="adm-btn adm-btn--approve" onClick={() => choose(preview)}>Bu egzersizi seç</button>
          <button type="button" className="adm-btn" onClick={() => setCandidate(null)}>Adayı reddet</button>
        </div>
      </div> : <p className="adm-live-picker-empty">İçeriğini incelemek için listeden bir egzersiz seçin.</p>}
    </div>
  </section>;
}
