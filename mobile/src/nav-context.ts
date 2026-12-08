import { createContext, useContext } from 'react';

export type TabKey = 'inbox' | 'plan' | 'people' | 'assistant' | 'settings';

export type Route =
  | { name: 'record' }
  | { name: 'capture'; mode?: 'audio' | 'whatsapp' | 'email' | 'paste' }
  | { name: 'conversation'; id: string }
  | { name: 'review'; conversationId?: string }
  | { name: 'sync' };

export interface NavigationValue {
  tab: TabKey;
  setTab: (tab: TabKey) => void;
  stack: Route[];
  push: (route: Route) => void;
  pop: () => void;
  replaceAll: (route: Route) => void;
  resetToTab: (tab: TabKey) => void;
}

export const NavigationContext = createContext<NavigationValue | null>(null);

export function useNavigation(): NavigationValue {
  const context = useContext(NavigationContext);
  if (!context) throw new Error('useNavigation must be used inside the navigator');
  return context;
}
