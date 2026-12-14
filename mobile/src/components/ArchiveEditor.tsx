import { useEffect, useRef } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import type { FormScope } from '../formDraftEngine';
import { useFormDrafts } from '../useFormDrafts';
import { Button, ErrorBox, Field, IconButton, Page, ThemedModal, useAction, useUI } from '../ui';
import { FormDraftPanel, FormRichText } from './FormDraftPanel';
import type { EditorHandle } from './RichEditor';

export function useArchiveForm(scope: FormScope, reload: () => void) {
  const editor = useFormDrafts(scope, scope.kind === 'personal' || scope.kind === 'notes');
  const reloadCurrent = useRef(reload);
  reloadCurrent.current = reload;
  const draft = editor.engine?.draft;
  const savedVersion = draft && !draft.dirty ? draft.version : null;
  useEffect(() => { if (savedVersion) reloadCurrent.current(); }, [savedVersion]);
  return editor;
}

export function ArchiveEditor({ editor, title, exerciseTransfer }: {
  editor: ReturnType<typeof useArchiveForm>; title: string; exerciseTransfer?: boolean;
}) {
  const { styles } = useUI();
  const { height } = useWindowDimensions();
  const rich = useRef<EditorHandle>(null);
  const action = useAction();
  const draft = editor.engine?.draft;
  if (!draft) return null;

  const world = draft.kind === 'world';
  const personal = draft.kind === 'personal';
  const contentField = personal ? 'content' : 'body';
  const titleField = world ? 'name' : 'title';
  const close = () => action.run(async () => {
    await rich.current?.flush();
    await editor.engine?.settle();
    await editor.close();
  });
  const save = () => action.run(async () => {
    await rich.current?.flush();
    await editor.save();
  });

  return <ThemedModal animationType="slide" onRequestClose={close}>
    <Page modal safeTop keyboardVerticalOffset={0} contentStyle={{ maxWidth: 720, gap: 12 }} header={
      <View style={{ paddingHorizontal: 20, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text accessibilityRole="header" style={[styles.heading, { flex: 1 }]}>{title}</Text>
        <IconButton icon="close-outline" label="Düzenlemeyi kapat" onPress={close}/>
      </View>
    }>
      {exerciseTransfer && <Text accessibilityLiveRegion="polite" style={styles.text}>Bu not yazı egzersizinden oluşturuldu.</Text>}
      <ErrorBox error={action.error}/>
      <FormDraftPanel editor={editor}/>
      {!draft.conflict && <>
        <Field label={world ? 'Ad' : 'Başlık'} value={draft.data[titleField]} maxLength={world ? 120 : undefined}
          onChangeText={value => editor.update({ [titleField]: value })}/>
        {world ? <>
          <Field label="Açıklama" multiline maxLength={2000} value={draft.data.description} onChangeText={description => editor.update({ description })}/>
          <Field label="Ek notlar" multiline maxLength={2000} value={draft.data.notes} onChangeText={notes => editor.update({ notes })}/>
        </> : <FormRichText key={draft.localId} editorRef={rich} height={Math.min(460, Math.max(160, height * .49))}
          initial={draft.data[contentField]}
          onChange={text => { if (text !== editor.engine?.draft.data[contentField]) editor.update({ [contentField]: text }); }}
          onBlur={() => { void editor.save(); }}/>}
        <Button title={world ? 'Kaydet' : 'Notu kaydet'} icon="checkmark-outline" disabled={!draft.data[titleField].trim()}
          busy={action.busy || editor.engine?.busy} onPress={save}/>
      </>}
    </Page>
  </ThemedModal>;
}
