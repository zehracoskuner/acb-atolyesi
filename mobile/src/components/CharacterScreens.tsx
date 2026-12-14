import { useEffect, useRef, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { overlayColors } from '../palette';
import { Ionicons } from '@expo/vector-icons';
import { PORTRAIT_MAX_INPUT_BYTES } from '../../../shared/characterPortrait.js';
import { api, characterPortrait, characterPortraitSource } from '../api';
import { characterDisplayColor, characterFields, deleteCharacterRelation, relationMeta, relationPerspective, relationshipBody, relationshipTypes, saveCharacter, type CharacterRelation } from '../characters';
import { pickAndUpload } from '../images';
import type { Character } from '../types';
import { Button, Chip, Empty, ErrorBox, Field, fonts, IconButton, Loading, SearchField, TextAction, useAction, useUI, ThemedModal } from '../ui';
import { focusReaderControl } from './ReaderControls';

export type DialogState = { mode: 'new' } | { mode: 'detail' | 'edit' | 'relation'; id: string; target?: string };

function Portrait({ character, onPress }: { character: Character; onPress: () => void }) {
  const { colors, styles } = useUI();
  const [uri, setUri] = useState('');
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(!!character.imageUrl);
  const [attempt, setAttempt] = useState(0);
  const tint = characterDisplayColor(character.color, colors.accent);
  const initials = character.name.trim().split(/\s+/).slice(0, 2).map(word => [...word][0]).join('').toLocaleUpperCase('tr') || '?';

  useEffect(() => {
    const url = character.imageUrl;
    if (!url) return;
    const source = characterPortraitSource(url);
    setUri(''); setLoading(true); setFailed(false);
    if (!source) { setFailed(true); setLoading(false); return; }
    if ('uri' in source) { setUri(source.uri); return; }
    const request = new AbortController();
    const timeout = setTimeout(() => {
      request.abort();
      setLoading(false); setFailed(true);
    }, 15000);
    void characterPortrait(url, request.signal).then(value => {
      if (!request.signal.aborted) setUri(value);
    }).catch(() => {
      if (!request.signal.aborted) { setLoading(false); setFailed(true); }
    }).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); request.abort(); };
  }, [character.imageUrl, attempt]);

  return <View style={{ gap: 4 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={character.imageUrl ? 'Fotoğraf seçenekleri' : 'Fotoğraf ekle'} onPress={onPress}
      style={({ pressed }) => ({ height: 220, alignItems: 'center', justifyContent: 'center', borderRadius: 14, overflow: 'hidden',
        backgroundColor: pressed ? colors.pressedSurface : colors.surfaceSecondary })}>
      <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, right: 0, backgroundColor: tint, opacity: .14 }}/>
      {!loading && (!uri || failed) && <Text style={[styles.title, { fontSize: 46, color: colors.accent }]}>{initials}</Text>}
      {loading && <Loading/>}
      {!!uri && !failed && <>
        {!loading && <Image accessible={false} source={{ uri }} resizeMode="cover" blurRadius={16}
          style={[StyleSheet.absoluteFillObject, { width: '100%', height: '100%', opacity: .38 }]}/>}
        <Image key={attempt} accessible={false} source={{ uri }} resizeMode="contain" accessibilityIgnoresInvertColors
          onLoad={() => setLoading(false)} onError={() => { setLoading(false); setFailed(true); }}
          style={[StyleSheet.absoluteFillObject, { width: '100%', height: '100%' }]}/>
      </>}
      <View pointerEvents="none" style={{ position: 'absolute', right: 10, bottom: 10, width: 42, height: 42, borderRadius: 21, backgroundColor: colors.surfaceRaised, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="camera-outline" size={21} color={colors.accent}/>
      </View>
    </Pressable>
    {failed && <TextAction title="Fotoğrafı yeniden görüntüle" icon="refresh-outline" onPress={() => setAttempt(value => value + 1)}/>}
  </View>;
}

type DialogProps = {
  dialog: DialogState; workId: string; characters: Character[]; relations: CharacterRelation[];
  onClose: () => void; onShow: (dialog: DialogState) => void; onStartLink: (id: string) => void;
  onSaved: (character: Character) => void; onDeleted: (id: string) => void;
  onRelationSaved: (relation: CharacterRelation) => void; onRelationDeleted: (id: string) => void;
};
export function CharacterDialog({ dialog, workId, characters, relations, onClose, onShow, onStartLink, onSaved, onDeleted, onRelationSaved, onRelationDeleted }: DialogProps) {
  const { colors, styles } = useUI();
  const { mode } = dialog;
  const character = mode === 'new' ? undefined : characters.find(item => item._id === dialog.id);
  const [original] = useState(character);
  const action = useAction();
  const heading = useRef<Text>(null);
  const [name, setName] = useState(character?.name ?? '');
  const [role, setRole] = useState(character?.role ?? '');
  const [editingPhoto, setEditingPhoto] = useState(false);
  const [manage, setManage] = useState(false);
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState(mode === 'relation' ? dialog.target ?? '' : '');
  const [linkType, setLinkType] = useState('');
  const [custom, setCustom] = useState(false);
  const [linkSettings, setLinkSettings] = useState(false);
  const [direction, setDirection] = useState('mutual');
  const [strength, setStrength] = useState(3);
  const [description, setDescription] = useState('');
  const fieldDirty = (mode === 'new' || mode === 'edit') && (name !== (original?.name ?? '') || role !== (original?.role ?? ''));
  const relationDirty = mode === 'relation' && Boolean(linkType || target !== (dialog.target ?? '') || direction !== 'mutual' || strength !== 3 || description);

  const close = () => {
    if (action.busy) return;
    if (!fieldDirty && !relationDirty) { onClose(); return; }
    Alert.alert('Değişiklikler kaydedilmedi', 'Kaydetmeden çıkmak istiyor musun?', [
      { text: 'Vazgeç', style: 'cancel' }, { text: 'Çık', style: 'destructive', onPress: onClose },
    ]);
  };

  const title = mode === 'new' ? 'Yeni karakter' : mode === 'edit' ? 'Karakteri düzenle' : mode === 'relation' ? 'Bağ kur' : character?.name ?? 'Karakter';
  const portraitPath = character ? `/characters/${encodeURIComponent(character._id)}/portrait?workId=${encodeURIComponent(workId)}` : '';
  const loadPhoto = () => action.run(async () => {
    if (!portraitPath) return;
    const result = await pickAndUpload<{ item: Character }>(portraitPath, 'file', {
      maxBytes: PORTRAIT_MAX_INPUT_BYTES, formats: ['image/jpeg', 'image/png', 'image/webp'],
    });
    if (result) { onSaved(result.item); setEditingPhoto(false); }
  });
  const removePhoto = () => Alert.alert('Fotoğraf kaldırılsın mı?', '', [
    { text: 'Vazgeç', style: 'cancel' }, { text: 'Kaldır', style: 'destructive', onPress: () => action.run(async () => {
      const { item } = await api<{ item: Character }>(portraitPath, 'DELETE');
      onSaved(item); setEditingPhoto(false);
    }) },
  ]);
  const related = character ? relations.filter(r => r.from === character._id || r.to === character._id) : [];
  const save = () => action.run(async () => {
    const { item } = await saveCharacter(workId, { ...characterFields(original), name, role }, original);
    onSaved(item);
    onShow({ mode: 'detail', id: item._id });
  });
  const remove = () => {
    if (!character) return;
    Alert.alert(`“${character.name}” silinsin mi?`, 'Karakter ve bağları haritadan kalkacak.', [
      { text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => action.run(async () => {
        await api(`/characters/${encodeURIComponent(character._id)}?workId=${encodeURIComponent(workId)}`, 'DELETE');
        onDeleted(character._id);
      }) },
    ]);
  };
  const submitLink = () => action.run(async () => {
    if (!character || !characters.some(item => item._id === target && item._id !== character._id)) return;
    const { item } = await api<{ item: CharacterRelation }>('/relationships', 'POST', relationshipBody(workId, character._id, target, linkType, direction, strength, description));
    onRelationSaved(item);
    onShow({ mode: 'detail', id: character._id });
  });
  const candidate = characters.find(item => item._id === target);
  const targets = characters.filter(item => item._id !== character?._id && item.name.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr')));
  const existingTypes = new Map(relations.map(relation => {
    const meta = relationMeta(relation.type, relation.typeName);
    return [meta.key, { value: meta.label, title: meta.label }];
  }));
  for (const [key, label] of Object.entries(relationshipTypes)) existingTypes.set(key, { value: key, title: label });

  return <ThemedModal transparent animationType="fade" onRequestClose={close} onShow={() => focusReaderControl(heading.current)}>
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1, backgroundColor: overlayColors.scrim }}>
      <SafeAreaView style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <Pressable accessible={false} onPress={close} style={StyleSheet.absoluteFillObject}/>
      <View accessibilityViewIsModal style={{ width: '100%', maxWidth: 550, maxHeight: '92%', borderRadius: 19, overflow: 'hidden', backgroundColor: colors.modalSurface }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingHorizontal: 18, paddingVertical: 8 }}>
          <Text ref={heading} accessible accessibilityRole="header" numberOfLines={2} style={[styles.heading, { flex: 1 }]}>{title}</Text>
          {mode === 'detail' && character && <IconButton icon="ellipsis-horizontal" label="Karakter işlemleri" active={manage} onPress={() => setManage(!manage)}/>}
          <IconButton icon="close-outline" label="Pencereyi kapat" onPress={close}/>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: 20, gap: 14 }}>
          <ErrorBox error={action.error}/>
          {mode !== 'new' && !character ? <Empty title="Karakter bulunamadı."/> : null}
          {mode === 'new' || mode === 'edit' ? <>
            <Field label="Ad" maxLength={120} value={name} onChangeText={setName} editable={!action.busy}/>
            <Field label="Rol (isteğe bağlı)" maxLength={120} value={role} onChangeText={setRole} editable={!action.busy}/>
            <Button title="Kaydet" disabled={!name.trim() || !fieldDirty} busy={action.busy} onPress={save}/>
          </> : null}
          {mode === 'detail' && character ? <>
            <Portrait key={character.imageUrl || 'initials'} character={character} onPress={() => {
              if (action.busy) return;
              if (character.imageUrl) setEditingPhoto(current => !current);
              else void loadPhoto();
            }}/>
            {editingPhoto && <View style={styles.row}>
              <TextAction title="Fotoğrafı değiştir" icon="image-outline" disabled={action.busy} onPress={loadPhoto}/>
              <TextAction title="Fotoğrafı kaldır" icon="trash-outline" disabled={action.busy} onPress={removePhoto}/>
            </View>}
            <View style={styles.row}>
              <TextAction title="Düzenle" icon="create-outline" disabled={action.busy} onPress={() => onShow({ mode: 'edit', id: character._id })}/>
              {characters.length > 1 && <TextAction title="Bağ kur" icon="link-outline" disabled={action.busy} onPress={() => onStartLink(character._id)}/>}
              {manage && <TextAction title="Karakteri sil" icon="trash-outline" disabled={action.busy} onPress={remove}/>}
            </View>
            {!!character.role && <Text style={[styles.text, { fontFamily: fonts.semibold }]}>{character.role}</Text>}
            {!!character.tagline && <Text style={styles.muted}>{character.tagline}</Text>}
            {!!character.notes && <Text selectable style={styles.prose}>{character.notes}</Text>}
            {related.length > 0 && <View style={{ gap: 7 }}>
              <Text accessibilityRole="header" style={styles.heading}>Bağlar</Text>
              {related.map(relation => {
                const { otherId, direction: relationDirection } = relationPerspective(relation, character._id);
                const other = characters.find(item => item._id === otherId);
                if (!other) return null;
                const { label } = relationMeta(relation.type, relation.typeName);
                return <View key={relation._id} style={{ paddingVertical: 4, borderBottomWidth: 1, borderColor: colors.divider }}>
                  <TextAction title={other.name} icon="chevron-forward-outline" disabled={action.busy} onPress={() => onShow({ mode: 'detail', id: other._id })}/>
                  <Text style={styles.muted}>{label} · {relationDirection}</Text>
                  {!!relation.label && <Text style={styles.text}>{relation.label}</Text>}
                  {manage && <TextAction title="Bağı sil" icon="trash-outline" disabled={action.busy} onPress={() => Alert.alert('Bağ silinsin mi?', label, [
                    { text: 'Vazgeç', style: 'cancel' }, { text: 'Sil', style: 'destructive', onPress: () => action.run(async () => { await deleteCharacterRelation(workId, relation._id); onRelationDeleted(relation._id); }) },
                  ])}/>}
                </View>;
              })}
            </View>}
          </> : null}
          {mode === 'relation' && character ? <>
            <Text style={styles.text}>{character.name}{candidate ? ' · ' + candidate.name : ''}</Text>
            {!dialog.target && <>
              <SearchField value={query} onChangeText={setQuery} placeholder="Karakter ara…"/>
              <View style={styles.row}>{targets.map(item => <Chip key={item._id} title={item.name} selected={target === item._id} disabled={action.busy} onPress={() => setTarget(item._id)}/>)}</View>
            </>}
            <Text style={styles.muted}>Bağın türü</Text>
            <View style={styles.row}>{[...existingTypes].map(([key, type]) => <Chip key={key} title={type.title} selected={!custom && linkType === type.value}
              disabled={action.busy} onPress={() => { setCustom(false); setLinkType(type.value); }}/>)}</View>
            <TextAction title="Özel bağ" disabled={action.busy} onPress={() => { setCustom(true); setLinkType(''); }}/>
            {custom && <Field label="Bağın adı" maxLength={80} value={linkType} onChangeText={setLinkType} editable={!action.busy}/>}
            <TextAction title={linkSettings ? 'Ayrıntıları gizle' : 'Bağ ayrıntıları'} icon={linkSettings ? 'chevron-up-outline' : 'chevron-down-outline'} onPress={() => setLinkSettings(current => !current)}/>
            {linkSettings && <>
              <View style={styles.row}>{[['outgoing', 'Giden'], ['incoming', 'Gelen'], ['mutual', 'Karşılıklı']].map(([key, label]) => <Chip key={key} title={label!} selected={direction === key} disabled={action.busy} onPress={() => setDirection(key!)}/>)}</View>
              <Text style={styles.muted}>Bağın gücü</Text>
              <View style={styles.row}>{[1, 2, 3, 4, 5].map(value => <Chip key={value} title={String(value)} selected={strength === value} disabled={action.busy} onPress={() => setStrength(value)}/>)}</View>
              <Field label="Açıklama (isteğe bağlı)" multiline maxLength={200} value={description} onChangeText={setDescription} editable={!action.busy}/>
            </>}
            <Button title="Bağı kaydet" disabled={!candidate || !linkType.trim()} busy={action.busy} onPress={submitLink}/>
          </> : null}
        </ScrollView>
      </View>
      </SafeAreaView>
    </KeyboardAvoidingView>
  </ThemedModal>;
}
