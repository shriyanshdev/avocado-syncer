import { ActivityIndicator, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, fonts, radii, spacing, text } from '../theme';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'gold' | 'dark';
type Size = 'sm' | 'md' | 'lg';

interface ButtonProps {
  label?: string;
  onPress?: () => void;
  variant?: Variant;
  size?: Size;
  icon?: keyof typeof Ionicons.glyphMap;
  trailingIcon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  fullWidth?: boolean;
  style?: StyleProp<ViewStyle>;
  iconOnly?: boolean;
  accessibilityLabel?: string;
}

const palette: Record<Variant, { bg: string; fg: string; border: string; glow: string }> = {
  primary: { bg: colors.deep, fg: colors.cream, border: colors.deep, glow: 'rgba(23, 51, 37, 0.22)' },
  secondary: { bg: colors.surface, fg: colors.deep, border: colors.borderStrong, glow: 'rgba(23, 51, 37, 0.06)' },
  ghost: { bg: 'transparent', fg: colors.deep, border: 'transparent', glow: 'transparent' },
  danger: { bg: colors.dangerSoft, fg: colors.danger, border: '#EBC6C0', glow: 'rgba(174, 66, 57, 0.12)' },
  gold: { bg: colors.gold, fg: '#33240A', border: colors.gold, glow: 'rgba(215, 160, 58, 0.35)' },
  dark: { bg: colors.deepSoft, fg: colors.cream, border: colors.deepSoft, glow: 'rgba(23, 51, 37, 0.18)' },
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'md',
  icon,
  trailingIcon,
  loading = false,
  disabled = false,
  fullWidth = false,
  style,
  iconOnly = false,
  accessibilityLabel,
}: ButtonProps) {
  const colorsFor = palette[variant];
  const sizes = {
    sm: { height: 38, paddingHorizontal: spacing.lg, fontSize: 13, icon: 16 },
    md: { height: 48, paddingHorizontal: spacing.xl, fontSize: 15, icon: 18 },
    lg: { height: 56, paddingHorizontal: spacing.xxl, fontSize: 16, icon: 20 },
  }[size];

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      style={({ pressed }) => [
        styles.base,
        {
          minHeight: sizes.height,
          paddingVertical: iconOnly ? 0 : spacing.sm,
          paddingHorizontal: iconOnly ? 0 : sizes.paddingHorizontal,
          width: iconOnly ? sizes.height : undefined,
          height: iconOnly ? sizes.height : undefined,
          backgroundColor: colorsFor.bg,
          borderColor: colorsFor.border,
          opacity: disabled ? 0.45 : 1,
          transform: [{ scale: pressed ? 0.972 : 1 }],
        },
        pressed && styles.pressed,
        fullWidth && styles.fullWidth,
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator size="small" color={colorsFor.fg} />
      ) : (
        <View style={styles.inner}>
          {icon ? <Ionicons name={icon} size={sizes.icon} color={colorsFor.fg} /> : null}
          {label && !iconOnly ? (
            <Text
              style={[styles.label, { color: colorsFor.fg, fontSize: sizes.fontSize }]}
              numberOfLines={2}
            >
              {label}
            </Text>
          ) : null}
          {trailingIcon ? <Ionicons name={trailingIcon} size={sizes.icon - 2} color={colorsFor.fg} /> : null}
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radii.pill,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.92,
  },
  fullWidth: {
    alignSelf: 'stretch',
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    maxWidth: '100%',
  },
  label: {
    ...text.body,
    fontFamily: fonts.sansSemi,
    letterSpacing: 0.1,
    flexShrink: 1,
    textAlign: 'center',
  },
});
