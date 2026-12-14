import { useEffect, useRef } from 'react';
import { Asset } from 'expo-asset';
import { watchResultMotion } from '../../../shared/liveWritingResultMotion.js';
import { resultMotionAllowed } from '../../../shared/liveWritingResultThemes.js';
import type { ResultThemeMotionProps } from './ResultThemeMotion';

export const supportsResultMotion = true;
export default function ResultThemeMotion({ asset, focal }: ResultThemeMotionProps) {
  const container = useRef<HTMLDivElement>(null);
  const position = focal.map(value => `${value * 100}%`).join(' ');
  useEffect(() => {
    if (!container.current) return;
    return watchResultMotion(container.current, Asset.fromModule(asset).uri, 'mp4', position, (active, reduced) =>
      resultMotionAllowed({ stillReady: true, hasMotion: true, motion: true, active, reduced }));
  }, [asset, position]);
  return <div aria-hidden ref={container} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}/>;
}
