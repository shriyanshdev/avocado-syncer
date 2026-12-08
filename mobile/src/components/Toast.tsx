import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, radii, shadow, spacing, fonts, text } from '../theme';

export type ToastTone = 'success' | 'error' | 'info' | 'warning';

interface ToastState {
  message: string;
  tone: ToastTone;
}

const ToastContext = createContext<{ show: (message: string, tone?: ToastTone) => void } | null>(null);

const toneStyle: Record<ToastTone, { bg: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  success: { bg: colors.deep, fg: colors.cream, icon: 'checkmark-circle' },
  error: { bg: '#5C2A25', fg: '#FFEDEA', icon: 'alert-circle' },
  info: { bg: colors.surface, fg: colors.ink, icon: 'information-circle' },
  warning: { bg: colors.gold, fg: '#3A2A08', icon: 'warning' },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();

  const show = useCallback((message: string, tone: ToastTone = 'info') => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ message, tone });
    timer.current = setTimeout(() => setToast(null), tone === 'error' ? 5000 : 3400);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const palette = toast ? toneStyle[toast.tone] : toneStyle.info;

  return (
    <ToastContext.Provider value={{ show }}>
      {children}
      {toast ? (
        <View style={[styles.host, { top: insets.top + spacing.sm }]} pointerEvents="box-none">
          <Pressable
            style={[styles.toast, { backgroundColor: palette.bg }]}
            onPress={() => setToast(null)}
            accessibilityRole="alert"
          >
            <Ionicons name={palette.icon} size={18} color={palette.fg} />
            <Text style={[styles.message, { color: palette.fg }]} numberOfLines={4}>
              {toast.message}
            </Text>
            <Ionicons name="close" size={15} color={palette.fg} style={styles.close} />
          </Pressable>
        </View>
      ) : null}
    </ToastContext.Provider>
  );
}

export function useToast(): { show: (message: string, tone?: ToastTone) => void } {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: spacing.lg,
    right: spacing.lg,
    zIndex: 100,
    alignItems: 'center',
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.lg,
    borderRadius: radii.lg,
    maxWidth: 560,
    width: '100%',
    ...shadow,
  },
  message: {
    ...text.small,
    flex: 1,
    fontFamily: fonts.sansSemi,
  },
  close: {
    opacity: 0.6,
  },
});
