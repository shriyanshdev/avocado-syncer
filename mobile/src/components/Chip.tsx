import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, radii, spacing, Tone, toneStyles, fonts } from '../theme';

interface ChipProps {
  label: string;
  selected?: boolean;
  onPress?: () => void;
  tone?: Tone;
  icon?: keyof typeof Ionicons.glyphMap;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
  muted?: boolean;
}

export function Chip({ label, selected, onPress, tone = 'neutral', icon, size = 'sm', style, muted }: ChipProps) {
  const palette = selected ? toneStyles.deep : muted ? toneStyles.neutral : toneStyles[tone];
  const content = (
    <View style={[styles.inner, icon ? styles.withIcon : null]}>
      {icon ? <Ionicons name={icon} size={size === 'sm' ? 12 : 14} color={palette.fg} /> : null}
      <Text
        style={[
          styles.label,
          { color: palette.fg, fontSize: size === 'sm' ? 11 : 13 },
          selected && styles.selectedLabel,
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );

  const base = [
    styles.base,
    {
      backgroundColor: palette.bg,
      borderColor: palette.border,
      paddingVertical: size === 'sm' ? 5 : 7,
      paddingHorizontal: size === 'sm' ? spacing.sm + 1 : spacing.md,
    },
    style,
  ];

  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityState={{ selected: Boolean(selected) }}
        style={({ pressed }) => [...base, styles.touchTarget, pressed && styles.pressed]}
      >
        {content}
      </Pressable>
    );
  }
  return <View style={base}>{content}</View>;
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radii.pill,
    borderWidth: 1,
    alignSelf: 'flex-start',
  },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  touchTarget: { minHeight: 48, justifyContent: 'center' },
  withIcon: {
    gap: 5,
  },
  label: {
    fontFamily: fonts.sansSemi,
    letterSpacing: 0.15,
  },
  selectedLabel: {
    fontFamily: fonts.sansSemi,
    letterSpacing: 0.2,
  },
  pressed: {
    opacity: 0.72,
  },
});
