import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { plainResultTheme, resultTheme } from '../../../shared/liveWritingResultThemes.js';
import { resultThemeAssets } from '../resultThemeAssets.generated';
import { useUI } from '../ui';

export default function ResultThemePreview({ id }: { id: string }) {
  return <Preview key={id} id={id}/>;
}

function Preview({ id }: { id: string }) {
  const { colors, styles } = useUI();
  const theme = resultTheme(id);
  const assets = resultThemeAssets[id]?.mobile;
  const [failed, setFailed] = useState<number[]>([]);
  const source = [assets?.preview, assets?.still].find(asset => asset != null && !failed.includes(asset));
  return <View style={{ gap: 6 }}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{
      width: '100%', maxWidth: 116, aspectRatio: 9 / 16, backgroundColor: colors.background,
      borderColor: colors.border, borderWidth: 1, borderRadius: 8, overflow: 'hidden',
    }}>
      {source != null && <Image source={source} resizeMode="cover" style={{ width: '100%', height: '100%' }}
        onError={() => setFailed(current => [...current, source])}/>}
    </View>
    {!!theme && <Text style={styles.muted}>{theme.description}</Text>}
    {source == null && id !== plainResultTheme && <Text style={styles.muted}>
      Bu mobil sürümde sabit önizleme kullanılamıyor. Sade zemin gösteriliyor.
    </Text>}
  </View>;
}
