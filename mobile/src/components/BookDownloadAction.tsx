import { useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { downloadBook } from '../bookDownloads';
import { canDownload } from '../offlineReading';
import type { Work } from '../types';
import { ErrorBox, TextAction, useUI } from '../ui';

export function BookDownloadAction({ account, work, actionTitle, onChanged }: {
  account: string; work: Work; actionTitle?: string; onChanged?: () => void;
}) {
  const { styles } = useUI();
  const [progress, setProgress] = useState<{ done: number; total: number }>();
  const [error, setError] = useState<unknown>();
  const [completed, setCompleted] = useState(false);
  const running = useRef(false);
  if (Platform.OS === 'web' || !canDownload(work)) return null;
  const start = async () => {
    if (running.current) return;
    running.current = true; setError(undefined); setCompleted(false); setProgress({ done: 0, total: 0 });
    try { await downloadBook(account, work, (done, total) => setProgress({ done, total })); setCompleted(true); }
    catch (failure) { setError(failure); }
    finally { running.current = false; setProgress(undefined); onChanged?.(); }
  };
  return <View>
    <TextAction title={progress ? 'İndiriliyor…' : error ? 'İndirmeyi tekrar dene' : completed ? 'Güncellemeleri kontrol et' : actionTitle || 'Kitabı indir'}
      icon="download-outline" disabled={!!progress} onPress={() => void start()}/>
    {progress && <Text accessibilityLiveRegion="polite" style={styles.muted}>{progress.total ? `${progress.done} / ${progress.total} bölüm` : 'Bölümler denetleniyor…'}</Text>}
    {completed && <Text accessibilityLiveRegion="polite" style={styles.muted}>Kitap çevrimdışı okumaya hazır.</Text>}
    <ErrorBox error={error}/>
  </View>;
}
