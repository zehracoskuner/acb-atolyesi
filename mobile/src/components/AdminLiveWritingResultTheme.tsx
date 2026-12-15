import { useState } from 'react';
import { Text, View } from 'react-native';
import { plainResultTheme, resultTheme, resultThemes, type ResultThemeInventory } from '../../../shared/liveWritingResultThemes.js';
import { adminResultThemes } from '../liveWriting';
import { Button, ErrorBox, SectionHeading, useUI } from '../ui';
import { useAdminAction } from './AdminShared';
import type { LiveEvent } from './AdminLiveWritingForms';
import { ResultThemeOption } from './LiveWritingResultAppearance';
import ResultThemePreview from './ResultThemePreview';

export default function AdminLiveWritingResultTheme({ item, reload }: { item: LiveEvent; reload: () => void }) {
  const { styles } = useUI();
  const action = useAdminAction();
  const current = item.resultThemeId ?? plainResultTheme;
  const [inventory, setInventory] = useState<ResultThemeInventory[]>();
  const [pending, setPending] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [preview, setPreview] = useState(false);
  const id = pending ?? current;
  const choices = resultThemes.filter(theme => theme.id === plainResultTheme ||
    inventory?.some(row => row.id === theme.id && (row.web.still || row.mobile.still)));
  return <View style={styles.card}>
    <SectionHeading title="Sonuç teması" detail={resultTheme(current)?.name ?? 'Sade'}/>
    {!inventory && <Button secondary busy={action.busy} title="Temayı değiştir"
      onPress={() => void action.run(async () => setInventory((await adminResultThemes.inventory()).themes))}/>}
    {inventory && <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Etkinlik varsayılanı">
        {choices.map(theme => <ResultThemeOption key={theme.id} title={theme.name} selected={id === theme.id}
          onPress={() => { setPending(theme.id); setSaved(false); }} disabled={action.busy}/>)}
      </View>
      {preview && <ResultThemePreview id={id}/>}
      <View style={styles.row}><Button secondary title={preview ? 'Önizlemeyi kapat' : 'Önizle'} onPress={() => setPreview(!preview)}/>
      <Button secondary title="Temayı kaydet" busy={action.busy} disabled={id === current}
        onPress={() => void action.run(async () => {
          await adminResultThemes.update(item._id, item.revision, id);
          await reload();
          setSaved(true);
        })}/></View>
      {saved && <Text accessibilityLiveRegion="polite" style={styles.text}>Tema kaydedildi.</Text>}
    </>}
    <ErrorBox error={action.error}/>
  </View>;
}
