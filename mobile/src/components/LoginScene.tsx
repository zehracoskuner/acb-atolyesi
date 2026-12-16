import { useIsFocused } from '@react-navigation/native';
import { useEvent } from 'expo';
import { VideoView, useVideoPlayer } from 'expo-video';
import { useEffect, useState } from 'react';
import { AccessibilityInfo, AppState, Image, Platform, StyleSheet, View } from 'react-native';
import dawnLibrary from '../../assets/login-library/dawn-library.jpg';
import libraryPoster from '../../assets/login-library/night-library-poster.png';
import libraryVideo from '../../assets/login-library/night-library.mp4';

const poster = typeof libraryPoster === 'string' ? { uri: libraryPoster } : libraryPoster;
const dawn = typeof dawnLibrary === 'string' ? { uri: dawnLibrary } : dawnLibrary;

export function useLoginMotion() {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') {
      const preference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
      if (!preference) return;
      const update = () => setAllowed(!preference.matches);
      update();
      preference.addEventListener('change', update);
      return () => preference.removeEventListener('change', update);
    }
    let active = true;
    let changed = false;
    const subscription = AccessibilityInfo.addEventListener('reduceMotionChanged', reduced => {
      changed = true;
      setAllowed(!reduced);
    });
    void AccessibilityInfo.isReduceMotionEnabled().then(reduced => {
      if (active && !changed) setAllowed(!reduced);
    }, () => {});
    return () => { active = false; subscription.remove(); };
  }, []);
  return allowed;
}

export function LoginScene({ dark, motionAllowed, paused }: { dark: boolean; motionAllowed: boolean; paused: boolean }) {
  return <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    aria-hidden style={[layout.scene, !dark && layout.dawnScene]}>
    <Image source={dark ? poster : dawn} style={dark ? StyleSheet.absoluteFill : layout.dawnImage}
      resizeMode="cover" fadeDuration={0}/>
    {dark && motionAllowed && <LoginVideo paused={paused}/>}
    {dark && <View style={layout.shade}/>}
  </View>;
}

function LoginVideo({ paused }: { paused: boolean }) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState !== 'background' && AppState.currentState !== 'inactive');
  const [hasFrame, setHasFrame] = useState(false);
  const player = useVideoPlayer(libraryVideo, video => {
    video.loop = true;
    video.muted = true;
    video.allowsExternalPlayback = false;
    video.keepScreenOnWhilePlaying = false;
  });
  const { status } = useEvent(player, 'statusChange', { status: player.status });
  const shouldPlay = !paused && focused && foreground;

  useEffect(() => {
    const subscription = AppState.addEventListener('change', value => setForeground(value === 'active'));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (!shouldPlay) player.pause();
    else if (status === 'readyToPlay') player.play();
  }, [player, shouldPlay, status]);

  return <VideoView player={player} style={[layout.video, (!hasFrame || status === 'error') && layout.hidden]}
    contentFit="cover" surfaceType="textureView" nativeControls={false} playsInline allowsVideoFrameAnalysis={false}
    onFirstFrameRender={() => setHasFrame(true)}/>;
}

const layout = StyleSheet.create({
  scene: { ...StyleSheet.absoluteFillObject, overflow: 'hidden', backgroundColor: '#18120F' },
  dawnScene: { backgroundColor: '#F5EFE3', alignItems: 'center' },
  dawnImage: { height: '100%', width: '100%', maxWidth: 680 },
  video: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  hidden: { opacity: 0 },
  shade: { ...StyleSheet.absoluteFillObject, backgroundColor: '#120D0926' },
});
