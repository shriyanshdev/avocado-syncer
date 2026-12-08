import { ReactNode } from 'react';
import { Pressable, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';

import { colors, radii, shadowSoft, spacing } from '../theme';

interface CardProps {
  children: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  tone?: 'surface' | 'cream' | 'sage' | 'gold' | 'clay' | 'deep';
}

const tones = {
  surface: colors.surface,
  cream: colors.surfaceAlt,
  sage: colors.sageSoft,
  gold: colors.goldSoft,
  clay: colors.claySoft,
  deep: colors.deep,
};

export function Card({ children, onPress, style, padded = true, tone = 'surface' }: CardProps) {
  const tinted = tone !== 'surface' && tone !== 'cream' && tone !== 'deep';
  const cardStyle = [
    styles.base,
    {
      backgroundColor: tones[tone],
      borderColor: tinted ? 'transparent' : tone === 'deep' ? colors.deep : colors.border,
    },
    tone === 'surface' || tone === 'cream' ? shadowSoft : null,
    padded && styles.padded,
    style,
  ];
  if (onPress) {
    return (
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        style={({ pressed }) => [cardStyle, pressed && styles.pressed]}
      >
        {children}
      </Pressable>
    );
  }
  return <View style={cardStyle}>{children}</View>;
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radii.lg,
    borderWidth: 1,
  },
  padded: {
    padding: spacing.lg,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.994 }],
  },
});
