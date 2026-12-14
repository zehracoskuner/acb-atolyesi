import { router, type Href } from 'expo-router';
import type { PropsWithChildren } from 'react';
import { useSession } from '../session';
import { Button, Page, Title } from '../ui';
import { TabPage } from './TabHeaderActions';
let destination: Href | null = null;
export function joinAtelier(returnTo?: Href, mode: 'login' | 'register' = 'login') { destination = returnTo || null; router.push(`/auth/${mode}`); }
export function afterLogin(): Href { const next = destination || '/(tabs)'; destination = null; return next; }
export function MemberGate({ children, title, returnTo, tab = false }: PropsWithChildren<{ title: string; returnTo?: Href; tab?: boolean }>) {
  const { user } = useSession();
  if (user) return children;
  const signIn = <Button title="Giriş yap" onPress={() => joinAtelier(returnTo)}/>;
  return tab ? <TabPage title={title}>{signIn}</TabPage> : <Page><Title>{title}</Title>{signIn}</Page>;
}
