import { isRunningInExpoGo } from 'expo';
import { router, useRootNavigationState } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

const shortcuts = [
  { id: 'resume-reading', title: 'Kaldığım yerden oku' },
  { id: 'resume-writing', title: 'Taslağıma dön' },
  { id: 'new-note', title: 'Yeni not' },
] as const;
export type QuickAction = typeof shortcuts[number]['id'];
export const isQuickAction = (value: string): value is QuickAction => shortcuts.some(item => item.id === value);
let initialHandled = false;

export function useHomeShortcuts(enabled: boolean) {
  const ready = !!useRootNavigationState()?.key;
  useEffect(() => {
    if (!enabled || !ready || Platform.OS === 'web' || isRunningInExpoGo()) return;
    let active = true;
    let subscription: { remove(): void } | undefined;
    const open = (action: { id: string }) => {
      if (active && isQuickAction(action.id)) router.push({ pathname: '/quick/[action]', params: { action: action.id } });
    };
    void import('expo-quick-actions').then(async actions => {
      if (!active || !await actions.isSupported() || !active) return;
      subscription = actions.addListener(open);
      if (!initialHandled) {
        initialHandled = true;
        if (actions.initial) open(actions.initial);
      }
      await actions.setItems([...shortcuts]);
    }).catch(() => {});
    return () => { active = false; subscription?.remove(); };
  }, [enabled, ready]);
}
