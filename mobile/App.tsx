import { useEffect } from 'react';
import { ActivityIndicator, AppState, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { useFonts } from 'expo-font';
import {
  Fraunces_400Regular,
  Fraunces_500Medium_Italic,
  Fraunces_600SemiBold,
} from '@expo-google-fonts/fraunces';
import {
  InstrumentSans_400Regular,
  InstrumentSans_500Medium,
  InstrumentSans_600SemiBold,
  InstrumentSans_700Bold,
} from '@expo-google-fonts/instrument-sans';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { AppNavigator } from './src/navigation';
import { ErrorBoundary } from './src/components/ErrorBoundary';
import { ToastProvider } from './src/components/Toast';
import { configureNotificationHandler } from './src/lib/notifications';
import { scanCallRecordings } from './src/lib/callPipeline';
import { useScheduleSync } from './src/lib/scheduleSync';
import { useStore } from './src/store/useStore';
import { colors, fonts, spacing, text } from './src/theme';

configureNotificationHandler();

export default function App() {
  useScheduleSync();
  const [fontsLoaded] = useFonts({
    [fonts.serif]: Fraunces_600SemiBold,
    [fonts.serifLight]: Fraunces_400Regular,
    [fonts.serifItalic]: Fraunces_500Medium_Italic,
    [fonts.sans]: InstrumentSans_400Regular,
    [fonts.sansMedium]: InstrumentSans_500Medium,
    [fonts.sansSemi]: InstrumentSans_600SemiBold,
    [fonts.sansBold]: InstrumentSans_700Bold,
  });
  const hydrated = useStore((state) => state.hydrated);
  const setHydrated = useStore((state) => state.setHydrated);
  const callFolderUri = useStore((state) => state.settings.call_recording_folder_uri);
  const autoImportCalls = useStore((state) => state.settings.auto_import_call_recordings);

  useEffect(() => {
    // If AsyncStorage is slow or unavailable, do not trap the user on the splash.
    const timeout = setTimeout(() => {
      if (!useStore.getState().hydrated) setHydrated(true);
    }, 2500);
    return () => clearTimeout(timeout);
  }, [setHydrated]);

  useEffect(() => {
    if (!hydrated || !callFolderUri || !autoImportCalls) return undefined;
    const run = async () => {
      const state = useStore.getState();
      if (!state.settings.call_recording_folder_uri || !state.settings.auto_import_call_recordings) {
        return;
      }
      try {
        const result = await scanCallRecordings();
        if (result.processed.length > 0) {
          console.log(`[Avocado] auto-imported ${result.processed.length} call recording(s).`);
        }
        if (result.failed.length > 0) {
          console.warn('[Avocado] call recording import failed:', result.failed);
        }
      } catch (error) {
        console.warn('[Avocado] automatic call recording scan skipped:', error);
      }
    };
    const timer = setTimeout(() => void run(), 5000);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void run();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [hydrated, callFolderUri, autoImportCalls]);

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {hydrated && fontsLoaded ? (
        <ErrorBoundary>
          <ToastProvider>
            <AppNavigator />
          </ToastProvider>
        </ErrorBoundary>
      ) : (
        <View style={styles.splash}>
          <View style={styles.logo}>
            <Ionicons name="leaf" size={36} color={colors.gold} />
          </View>
          <Text style={styles.wordmark}>Avocado</Text>
          <Text style={styles.tagline}>Promises, kept.</Text>
          <ActivityIndicator color={colors.sage} style={styles.spinner} />
        </View>
      )}
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: {
    flex: 1,
    backgroundColor: colors.cream,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: 96,
    height: 96,
    borderRadius: 34,
    backgroundColor: colors.deep,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.xl,
    transform: [{ rotate: '-4deg' }],
  },
  wordmark: {
    ...text.display,
    fontSize: 40,
    lineHeight: 44,
    color: colors.deep,
  },
  tagline: {
    ...text.small,
    fontFamily: fonts.serifItalic,
    fontSize: 15,
    color: colors.muted,
    marginTop: 2,
  },
  spinner: {
    marginTop: spacing.xl,
  },
});
