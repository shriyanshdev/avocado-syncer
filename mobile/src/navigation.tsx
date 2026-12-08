import { useEffect, useMemo, useState } from 'react';
import { BackHandler, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { NavigationContext, Route, TabKey } from './nav-context';
import { InboxScreen } from './screens/InboxScreen';
import { PlanScreen } from './screens/PlanScreen';
import { PeopleScreen } from './screens/PeopleScreen';
import { AssistantScreen } from './screens/AssistantScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { RecordScreen } from './screens/RecordScreen';
import { CaptureScreen } from './screens/CaptureScreen';
import { ConversationScreen } from './screens/ConversationScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { SyncScreen } from './screens/SyncScreen';
import { useStore } from './store/useStore';
import { colors, radii, spacing, fonts, text, shadowBar } from './theme';

interface TabMeta {
  key: TabKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
}

const TABS: TabMeta[] = [
  { key: 'inbox', label: 'Inbox', icon: 'file-tray-outline', activeIcon: 'file-tray-full' },
  { key: 'plan', label: 'Plan', icon: 'checkbox-outline', activeIcon: 'checkbox' },
  { key: 'people', label: 'People', icon: 'people-outline', activeIcon: 'people' },
  { key: 'assistant', label: 'Assistant', icon: 'sparkles-outline', activeIcon: 'sparkles' },
  { key: 'settings', label: 'Settings', icon: 'settings-outline', activeIcon: 'settings' },
];

export function AppNavigator() {
  const [tab, setTab] = useState<TabKey>('inbox');
  const [stack, setStack] = useState<Route[]>([]);
  const pending = useStore((state) => state.suggestions.filter((suggestion) => suggestion.status === 'pending').length);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const compact = width < 350;

  const navigation = useMemo(
    () => ({
      tab,
      setTab: (next: TabKey) => {
        setStack([]);
        setTab(next);
      },
      stack,
      push: (route: Route) => setStack((current) => [...current, route]),
      pop: () => setStack((current) => current.slice(0, -1)),
      replaceAll: (route: Route) => setStack([route]),
      resetToTab: (next: TabKey) => {
        setStack([]);
        setTab(next);
      },
    }),
    [tab, stack],
  );

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stack.length > 0) {
        setStack((current) => current.slice(0, -1));
        return true;
      }
      if (tab !== 'inbox') {
        setTab('inbox');
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [stack, tab]);

  const top = stack[stack.length - 1];

  return (
    <NavigationContext.Provider value={navigation}>
      <View style={styles.root}>
        <View style={styles.content}>
          {top ? (
            <StackScreen route={top} />
          ) : (
            <>
              {tab === 'inbox' ? <InboxScreen /> : null}
              {tab === 'plan' ? <PlanScreen /> : null}
              {tab === 'people' ? <PeopleScreen /> : null}
              {tab === 'assistant' ? <AssistantScreen /> : null}
              {tab === 'settings' ? <SettingsScreen /> : null}
            </>
          )}
        </View>
        {stack.length === 0 ? (
          <View style={[styles.tabBarWrap, { paddingBottom: Math.max(insets.bottom, 8) }]}>
            <View style={styles.tabBar}>
              {TABS.map((item) => {
                const active = tab === item.key;
                return (
                  <Pressable
                    key={item.key}
                    onPress={() => {
                      setStack([]);
                      setTab(item.key);
                    }}
                    style={({ pressed }) => [styles.tabItem, pressed && styles.tabPressed]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    accessibilityLabel={item.label}
                  >
                    <View style={[styles.iconWrap, active && styles.iconWrapActive]}>
                      <Ionicons
                        name={active ? item.activeIcon : item.icon}
                        size={20}
                        color={active ? colors.cream : colors.muted}
                      />
                      {item.key === 'plan' && pending > 0 ? (
                        <View style={styles.badge}>
                          <Text style={styles.badgeText}>{pending > 9 ? '9+' : pending}</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text
                      style={[
                        styles.tabLabel,
                        compact && styles.tabLabelCompact,
                        active && styles.tabLabelActive,
                      ]}
                      numberOfLines={1}
                    >
                      {item.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    </NavigationContext.Provider>
  );
}

function StackScreen({ route }: { route: Route }) {
  switch (route.name) {
    case 'record':
      return <RecordScreen />;
    case 'capture':
      return <CaptureScreen initialMode={route.mode} />;
    case 'conversation':
      return <ConversationScreen conversationId={route.id} />;
    case 'review':
      return <ReviewScreen conversationId={route.conversationId} />;
    case 'sync':
      return <SyncScreen />;
    default:
      return null;
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.cream,
  },
  content: {
    flex: 1,
  },
  tabBarWrap: {
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
    backgroundColor: colors.cream,
  },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.xl,
    paddingVertical: 7,
    paddingHorizontal: 6,
    ...shadowBar,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 3,
  },
  tabPressed: {
    opacity: 0.65,
  },
  iconWrap: {
    width: 42,
    height: 30,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {
    backgroundColor: colors.deep,
  },
  tabLabel: {
    ...text.micro,
    fontSize: 11,
    fontFamily: fonts.sansBold,
    color: colors.muted,
    letterSpacing: 0.1,
    textAlign: 'center',
    flexShrink: 1,
  },
  tabLabelCompact: {
    fontSize: 10,
    letterSpacing: 0,
  },
  tabLabelActive: {
    color: colors.deep,
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -3,
    minWidth: 15,
    height: 15,
    borderRadius: 8,
    paddingHorizontal: 3,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  badgeText: {
    fontSize: 8,
    fontFamily: fonts.sansBold,
    color: '#3A2A08',
  },
});
