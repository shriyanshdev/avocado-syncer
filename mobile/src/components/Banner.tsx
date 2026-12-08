import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, radii, spacing, fonts, text, Tone } from '../theme';

interface BannerProps {
  message: string;
  title?: string;
  tone?: 'info' | 'success' | 'warning' | 'error';
  icon?: keyof typeof Ionicons.glyphMap;
  onDismiss?: () => void;
  actionLabel?: string;
  onAction?: () => void;
  style?: object;
}

type BannerTone = 'info' | 'success' | 'warning' | 'error';

const palette: Record<BannerTone, { bg: string; border: string; fg: string; icon: keyof typeof Ionicons.glyphMap }> = {
  info: { bg: colors.sageSoft, border: colors.sageLine, fg: colors.deep, icon: 'leaf-outline' },
  success: { bg: colors.successSoft, border: '#C6DFCC', fg: colors.success, icon: 'checkmark-circle-outline' },
  warning: { bg: colors.goldSoft, border: '#E9D3A2', fg: '#7A5A12', icon: 'sunny-outline' },
  error: { bg: colors.dangerSoft, border: '#EBC6C0', fg: colors.danger, icon: 'alert-circle-outline' },
};

export function Banner({ message, title, tone = 'info', icon, onDismiss, actionLabel, onAction, style }: BannerProps) {
  const p = palette[tone];
  return (
    <View style={[styles.wrap, { backgroundColor: p.bg, borderColor: p.border }, style]}>
      <Ionicons name={icon ?? p.icon} size={19} color={p.fg} style={styles.icon} />
      <View style={styles.body}>
        {title ? <Text style={[styles.title, { color: p.fg }]}>{title}</Text> : null}
        <Text style={[styles.message, { color: p.fg }]}>{message}</Text>
        {actionLabel && onAction ? (
          <Pressable onPress={onAction} style={styles.action}>
            <Text style={[styles.actionLabel, { color: p.fg }]}>{actionLabel}</Text>
            <Ionicons name="arrow-forward" size={13} color={p.fg} />
          </Pressable>
        ) : null}
      </View>
      {onDismiss ? (
        <Pressable onPress={onDismiss} hitSlop={8} accessibilityLabel="Dismiss">
          <Ionicons name="close" size={16} color={p.fg} style={styles.dismiss} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    borderRadius: radii.md,
    borderWidth: 1,
    padding: spacing.md,
    gap: spacing.sm,
    alignItems: 'flex-start',
  },
  icon: {
    marginTop: 1,
  },
  body: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...text.small,
    fontFamily: fonts.sansBold,
  },
  message: {
    ...text.tiny,
    lineHeight: 17,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: spacing.xs,
  },
  actionLabel: {
    ...text.tiny,
    fontFamily: fonts.sansBold,
    textDecorationLine: 'underline',
  },
  dismiss: {
    opacity: 0.7,
    marginTop: 1,
  },
});
