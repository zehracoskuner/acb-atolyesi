import { useEffect, useRef, useState } from 'react';
import { Image, Text, View } from 'react-native';
import { availableShareFields, resultShareLabels } from '../../../shared/liveWritingPersonalResult';
import { exportFormatEntries, exportThemeFrame, exportThemeOptions, identityWarning, keepsakeDescription, personalDescription,
  type ExportActions, type PngArtwork } from '../../../shared/liveWritingExport';
import { resultTheme } from '../../../shared/liveWritingResultThemes.js';
import { bindResultExport } from '../../../shared/useLiveWritingExport';
import { useResultPngDelivery } from '../useResultPngDelivery';
import { resultFrameSource } from '../resultExportAssets';
import { resultThemeAssets } from '../resultThemeAssets.generated';
import { Button, Field, useUI } from '../ui';
import { ResultCheck } from './LiveWritingResult';
import Disclosure from './ResultDisclosure';
import ResultSheet from './ResultSheet';

const useResultExport = bindResultExport({ useEffect, useRef, useState });

async function pngArtwork(asset: number, themeId: string, dark: boolean): Promise<PngArtwork> {
  const theme = resultTheme(themeId);
  return { source: await resultFrameSource(asset), focal: theme?.focal?.mobile ?? [.5, .5], scrim: theme?.scrim?.[dark ? 'dark' : 'light'] ?? .45 };
}

export default function LiveWritingExport({ result, pageThemeId, api, allowed, refresh }: Omit<ExportActions, 'result'> & {
  result?: ExportActions['result']; pageThemeId: string;
}) {
  const { dark, styles } = useUI();
  const [open, setOpen] = useState(false);
  const { delivery, runner, native, gallery } = useResultPngDelivery();
  const still = resultThemeAssets[pageThemeId]?.mobile?.still;
  const personalArtwork = still == null ? undefined : { key: pageThemeId, load: () => pngArtwork(still, pageThemeId, dark) };
  const state = useResultExport({ result, api, allowed, refresh, dark, delivery,
    initialAspect: '9x16', defaultThemeId: pageThemeId, personalArtwork });
  if (!result) return <>{runner}</>;
  const themeOptions = exportThemeOptions(state.aspect, resultThemeAssets, 'mobile');
  const theme = themeOptions.find(option => option.id === (state.themeId ?? pageThemeId)) ?? themeOptions[0]!;
  const showWarning = state.selection.username || state.selection.award || state.selection.criterionAwards || state.selection.excerpt || state.selection.rank;
  const busy = !!state.busy;
  const makePreview = () => void state.preview(async input => {
    const asset = exportThemeFrame(theme.id, state.aspect, resultThemeAssets, 'mobile');
    return asset == null ? input : { ...input, artwork: await pngArtwork(asset, theme.id, dark) };
  });
  return <>
    {runner}
    <Button secondary title="PNG oluştur" onPress={() => setOpen(true)}/>
    <ResultSheet title="PNG oluştur" visible={open} onClose={() => setOpen(false)}>
      <Text style={styles.muted}>{keepsakeDescription}</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Görsel biçimi">
        <Text style={styles.text}>Görsel biçimi</Text>
        {exportFormatEntries.map(([key, value]) => <ResultCheck key={key} radio label={`${value.label} · ${value.width} × ${value.height}`}
          selected={key === state.aspect} disabled={busy} onPress={() => state.setAspect(key)}/>)}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Arka plan">
        <Text style={styles.text}>Arka plan</Text>
        {themeOptions.map(option => <ResultCheck key={option.id} radio label={option.name} selected={theme.id === option.id}
          disabled={busy} onPress={() => state.setTheme(option.id)}/>)}
      </View>
      <Text style={styles.text}>Görselde yer alacak bilgiler</Text>
      {availableShareFields(result).map(field => <ResultCheck key={field}
        label={resultShareLabels[field]}
        selected={!!state.selection[field]} disabled={busy} onPress={() => state.select(field)}/>)}
      {state.selection.excerpt && <>
        <Field label="Orijinal metninden alıntı (en fazla 180 karakter)" multiline value={state.excerpt} editable={!busy} onChangeText={state.setExcerpt}/>
        {!!state.excerpt && !state.valid && <Text style={styles.muted}>Metninden en fazla 180 karakteri olduğu gibi kopyala.</Text>}
      </>}
      {showWarning && <Text style={styles.muted}>{identityWarning}</Text>}
      <Button secondary title="PNG önizlemesini hazırla" busy={state.busy === 'preview'} disabled={busy || !state.valid} onPress={makePreview}/>
      {state.file && <>
        <Image accessibilityLabel="Paylaşım için hazırlanan etkinlik hatırası" accessibilityHint={state.description} accessible resizeMode="contain"
          source={{ uri: state.file.url }} style={{ width: '100%', aspectRatio: state.file.width / state.file.height, maxHeight: 480 }}/>
        {gallery && <Button secondary disabled={busy} title="Galeriye kaydet" onPress={() => void state.save(gallery)}/>}
        <Button secondary disabled={busy} title={native ? 'Dosyalar’a kaydet' : 'PNG indir'} onPress={() => void state.save()}/>
        {state.canShare && <Button disabled={busy} title="Paylaş" onPress={() => void state.share()}/>}
      </>}
      <Disclosure title="Kişisel sonuç kopyası">
        <Text style={styles.muted}>{personalDescription}</Text>
        <Button secondary disabled={busy} title={native ? 'Kişisel PNG kopyasını Dosyalar’a kaydet' : 'Kişisel PNG kopyasını indir'} onPress={() => void state.personal()}/>
        {state.pages?.map((page, index) => <Button key={page.name} secondary disabled={busy}
          title={`PNG ${index + 1} / ${state.pages?.length}`} onPress={() => void state.personalPage(page)}/>)}
      </Disclosure>
      {busy && <Text accessibilityLiveRegion="polite" style={styles.muted}>{state.busy === 'share' ? 'Paylaşım hazırlanıyor…' : 'PNG hazırlanıyor…'}</Text>}
      {!!state.status && <Text accessibilityLiveRegion="polite" style={styles.muted}>{state.status}</Text>}
      {!!state.error && <Text accessibilityRole="alert" style={styles.text}>{state.error}</Text>}
      {state.stale && <Button secondary disabled={busy} title="Güncel sonucu aç" onPress={refresh}/>}
    </ResultSheet>
  </>;
}
