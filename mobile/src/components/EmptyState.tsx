import { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, spacing, text } from '../theme';

interface EmptyStateProps {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  action?: ReactNode;
  tone?: 'sage' | 'gold' | 'clay';
}

const tones = {
  sage: { bg: colors.sageSoft, fg: colors.deep, seed: colors.gold },
  gold: { bg: colors.goldSoft, fg: '#8A6412', seed: colors.clay },
  clay: { bg: colors.claySoft, fg: colors.clay, seed: colors.gold },
};

export function EmptyState({ icon = 'leaf-outline', title, body, action, tone = 'sage' }: EmptyStateProps) {
  const palette = tones[tone];
  return (
    <View style={styles.wrap}>
      <View style={styles.medallionWrap}>
        <View style={styles.ring} />
        <View style={[styles.medallion, { backgroundColor: palette.bg }]}>
          <Ionicons name={icon} size={28} color={palette.fg} />
        </View>
        <View style={[styles.seed, { backgroundColor: palette.seed }]} />
      </View>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.body}>{body}</Text>
      {action ? <View style={styles.action}>{action}</View> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    paddingTop: spacing.xxl,
    paddingBottom: spacing.xxxl,
    paddingHorizontal: spacing.lg,
  },
  medallionWrap: {
    width: 104,
    height: 104,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.lg,
  },
  ring: {
    position: 'absolute',
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.sageLine,
  },
  medallion: {
    width: 74,
    height: 74,
    borderRadius: 37,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seed: {
    position: 'absolute',
    right: 9,
    bottom: 12,
    width: 10,
    height: 10,
    borderRadius: 5,
    borderWidth: 2,
    borderColor: colors.cream,
  },
  title: {
    ...text.serifTitle,
    fontSize: 21,
    lineHeight: 27,
    textAlign: 'center',
    marginBottom: 6,
  },
  body: {
    ...text.small,
    color: colors.muted,
    textAlign: 'center',
    maxWidth: 296,
    fontSize: 13.5,
    lineHeight: 20.5,
  },
  action: {
    marginTop: spacing.lg,
  },
});
