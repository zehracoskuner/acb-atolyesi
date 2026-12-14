import { useState } from 'react';
import { Text, View } from 'react-native';
import { plainResultTheme, resultTheme, resultThemes, type ResultThemeInventory } from '../../../shared/liveWritingResultThemes.js';
import { resultThemeInventoryLine } from '../../../shared/liveWritingResultAppearance';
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
  const id = pending ?? current;
  const choices = resultThemes.filter(theme => theme.id === plainResultTheme ||
    inventory?.some(row => row.id === theme.id && (row.web.still || row.mobile.still)));
  return <View style={styles.card}>
    <SectionHeading title="Varsayılan sonuç teması"/>
    <Text style={styles.text}>Seçili tema · {resultTheme(current)?.name ?? 'Sade'}</Text>
    {!inventory && <Button secondary busy={action.busy} title="Tema varlıklarını aç"
      onPress={() => void action.run(async () => setInventory((await adminResultThemes.inventory()).themes))}/>}
    {inventory && <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Etkinlik varsayılanı">
        {choices.map(theme => <ResultThemeOption key={theme.id} title={theme.name} selected={id === theme.id}
          onPress={() => { setPending(theme.id); setSaved(false); }} disabled={action.busy}/>)}
      </View>
      <ResultThemePreview id={id}/>
      <Button secondary title="Varsayılan temayı kaydet" busy={action.busy} disabled={id === current}
        onPress={() => void action.run(async () => {
          await adminResultThemes.update(item._id, item.revision, id);
          await reload();
          setSaved(true);
        })}/>
      {saved && <Text accessibilityLiveRegion="polite" style={styles.text}>Varsayılan tema kaydedildi.</Text>}
      {inventory.map(row => <View key={row.id} style={{ gap: 3 }}>
        <Text style={styles.text}>{resultTheme(row.id)?.name}</Text>
        {resultThemeInventoryLine(row).map(line => <Text key={line} style={styles.muted}>{line}</Text>)}
      </View>)}
    </>}
    <ErrorBox error={action.error}/>
  </View>;
}
