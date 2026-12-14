import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { bookmarkColors, defaultBookmarkColor, type BookmarkColor } from '../../../shared/bookmarkColors.js';
import type { ReaderPalette } from '../readerModel';
import { ReaderButton, ReaderField, ReaderSheet } from './ReaderControls';

export type BookmarkDetails = { color: BookmarkColor; note: string };

export function BookmarkEditor({ title, initial, palette, onSave, close }: { title: string; initial?: Partial<BookmarkDetails>;
  palette: ReaderPalette; onSave: (details: BookmarkDetails) => Promise<void>; close: () => void }) {
  const [color, setColor] = useState(initial?.color ?? defaultBookmarkColor);
  const [note, setNote] = useState(initial?.note ?? '');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const save = async () => {
    if (busy) return;
    setBusy(true); setError('');
    try { await onSave({ color, note: note.trim() }); close(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Ayraç kaydedilemedi.'); }
    finally { setBusy(false); }
  };
  return <ReaderSheet title={title} palette={palette} close={() => { if (!busy) close(); }} reducedMotion>
    <View style={{ flexDirection: 'row', gap: 4, flexWrap: 'wrap' }}>{(Object.keys(bookmarkColors) as BookmarkColor[]).map(id => {
      const item = bookmarkColors[id];
      return <Pressable key={id} accessibilityRole="button" accessibilityLabel={item.name} accessibilityState={{ selected: color === id }}
        onPress={() => setColor(id)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
        <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: item.paper, borderWidth: id === color ? 2 : 0,
          borderColor: item.ink, alignItems: 'center', justifyContent: 'center' }}>
          {id === color && <Ionicons name="checkmark" size={18} color={item.ink}/>}
        </View>
      </Pressable>;
    })}</View>
    <ReaderField label="Kişisel not (isteğe bağlı)" palette={palette} value={note} editable={!busy} onChangeText={setNote} maxLength={300}/>
    {!!error && <Text accessibilityRole="alert" style={{ color: palette.ink }}>{error}</Text>}
    <ReaderButton title="Ayracı kaydet" palette={palette} onPress={() => void save()} disabled={busy} primary/>
  </ReaderSheet>;
}
