import { useEffect, useState } from 'react';
import { Platform, Switch, Text, View } from 'react-native';
import { readHapticFeedback, setHapticFeedback } from '../hapticFeedback';
import { ErrorBox, useAction, useUI } from '../ui';

export function HapticSetting() {
  const { styles, colors } = useUI();
  const [enabled, setEnabled] = useState<boolean>();
  const action = useAction();
  useEffect(() => {
    if (Platform.OS === 'web') return;
    void action.run(async () => setEnabled(await readHapticFeedback()));
    // The preference is local to this device.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (Platform.OS === 'web') return null;
  return <>
    <View style={[styles.row, { minHeight: 48 }]}>
      <Text style={[styles.text, { flex: 1 }]}>Dokunsal geri bildirim</Text>
      <Switch accessibilityLabel="Dokunsal geri bildirim" value={enabled === true} disabled={enabled === undefined || action.busy}
        trackColor={{ false: colors.inputBorder, true: colors.accent }} thumbColor={enabled ? colors.onAccent : colors.surfaceRaised} ios_backgroundColor={colors.inputBorder}
        onValueChange={value => { void action.run(async () => { await setHapticFeedback(value); setEnabled(value); }); }}/>
    </View>
    <ErrorBox error={action.error} retry={() => action.run(async () => setEnabled(await readHapticFeedback()))}/>
  </>;
}
