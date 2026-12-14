import AsyncStorage from '@react-native-async-storage/async-storage';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { ReaderBlock } from './readerModel';

export const speechRates = [0.8, 1, 1.2] as const;
type Rate = typeof speechRates[number];
const blockKey = (block: ReaderBlock) => block.paragraphId || block.id;
let owner: symbol | undefined;
let stopFlight = Promise.resolve();

export function speechChunks(text: string, maxLength: number) {
  const limit = Math.max(2, Math.floor(maxLength));
  const items: string[] = [];
  let unread = text.trim();
  while (unread.length > limit) {
    let end = limit;
    const space = unread.lastIndexOf(' ', end);
    if (space >= end / 2) end = space;
    if (/[\uD800-\uDBFF]/.test(unread.charAt(end - 1))) end--;
    items.push(unread.slice(0, end));
    unread = unread.slice(end).trimStart();
  }
  if (unread) items.push(unread);
  return items;
}

export function useReaderSpeech(userId: string | undefined, chapterId: string, version: string | undefined, blocks?: ReaderBlock[]) {
  const paragraphs = useMemo(() => (blocks || []).filter(block => block.text.trim()), [blocks]);
  const key = userId && version ? `reader-speech.v1:${userId}:${chapterId}:${version}` : null;
  const rateKey = `reader-speech-rate.v1:${userId || 'guest'}`;
  const [rate, setRate] = useState<Rate>(1);
  const [position, setPosition] = useState<string>();
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const requested = useRef(false);
  const generation = useRef(0);
  const identity = useRef(Symbol());
  const native = useRef<typeof import('expo-speech') | null>(null);
  const positionRef = useRef<string | undefined>(undefined);
  const saving = useRef(Promise.resolve());
  const available = Platform.OS !== 'web' && paragraphs.length > 0;
  const remember = (id?: string) => {
    positionRef.current = id; setPosition(id);
    if (key) saving.current = saving.current.catch(() => {}).then(() =>
      id ? AsyncStorage.setItem(key, id) : AsyncStorage.removeItem(key));
    void saving.current.catch(() => {});
  };
  const pause = useCallback(() => {
    generation.current++;
    requested.current = false;
    setPlaying(false);
    const speech = native.current;
    if (owner === identity.current) {
      owner = undefined;
      if (speech) stopFlight = stopFlight.then(() => speech.stop()).catch(() => {});
    }
  }, []);
  useFocusEffect(useCallback(() => pause, [pause]));
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => { if (state === 'background') pause(); });
    return () => sub.remove();
  }, [pause]);
  useEffect(() => {
    let active = true;
    pause();
    positionRef.current = undefined; setPosition(undefined); setError('');
    if (key && Platform.OS !== 'web') void AsyncStorage.getItem(key).then(value => {
      if (active && value && !positionRef.current) { positionRef.current = value; setPosition(value); }
    }).catch(() => {});
    return () => { active = false; pause(); };
  }, [key, pause]);
  useEffect(() => {
    let active = true;
    if (Platform.OS !== 'web') void AsyncStorage.getItem(rateKey).then(value => {
      const saved = speechRates.find(candidate => String(candidate) === value);
      if (active && saved) setRate(saved);
    }).catch(() => {});
    return () => { active = false; };
  }, [rateKey]);

  const play = async (anchor?: string, resume = true) => {
    if (!available || requested.current) return;
    requested.current = true;
    const request = ++generation.current;
    const token = identity.current;
    setError(''); setPlaying(true);
    try {
      const speech = native.current ?? await import('expo-speech');
      native.current = speech;
      const voice = (await speech.getAvailableVoicesAsync()).find(item => /^tr(?:[-_]|$)/i.test(item.language));
      if (request !== generation.current) return;
      if (!voice) throw new Error('Telefonun ses ayarlarından bir Türkçe ses ekle.');
      const before = stopFlight;
      const pending = before.then(async () => {
        if (request !== generation.current) return;
        await speech.stop();
        if (request === generation.current) owner = token;
      });
      stopFlight = pending.catch(() => {});
      await pending;
      if (request !== generation.current || owner !== token) return;
      const desired = resume ? positionRef.current : undefined;
      const saved = paragraphs.findIndex(block => blockKey(block) === desired);
      const first = saved >= 0 ? saved : Math.max(0, paragraphs.findIndex(block => block.id === anchor || blockKey(block) === anchor));
      const limit = Math.max(100, Math.min(1600, speech.maxSpeechInputLength));
      const speakParagraph = (index: number) => {
        if (request !== generation.current || owner !== token) return;
        const block = paragraphs[index];
        if (!block) { remember(); pause(); return; }
        remember(blockKey(block));
        const parts = speechChunks(block.text, limit);
        const speakPart = (part: number) => {
          if (request !== generation.current || owner !== token) return;
          const chunk = parts[part];
          if (!chunk) { speakParagraph(index + 1); return; }
          try {
            speech.speak(chunk, { language: voice.language, voice: voice.identifier, rate, useApplicationAudioSession: false,
              onDone: () => speakPart(part + 1),
              onError: () => { if (request === generation.current && owner === token) { setError('Sesli okuma başlatılamadı.'); pause(); } },
              onStopped: () => { if (request === generation.current && owner === token) { owner = undefined; requested.current = false; setPlaying(false); } },
            });
          } catch { if (request === generation.current && owner === token) { setError('Sesli okuma başlatılamadı.'); pause(); } }
        };
        speakPart(0);
      };
      speakParagraph(first);
    } catch (failure) {
      if (request === generation.current) {
        setError(failure instanceof Error ? failure.message : 'Sesli okuma başlatılamadı.');
        pause();
      }
    }
  };
  const changeRate = (value: Rate) => {
    setRate(value);
    void AsyncStorage.setItem(rateKey, String(value)).catch(() => {});
  };
  const stop = () => { pause(); remember(); };
  return { available, playing, error, position, rate, play, pause, stop, changeRate };
}
