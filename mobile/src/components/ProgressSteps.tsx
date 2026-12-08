import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { colors, spacing, fonts, text } from '../theme';

interface ProgressStepsProps {
  steps: string[];
  current: number;
  failed?: boolean;
}

export function ProgressSteps({ steps, current, failed = false }: ProgressStepsProps) {
  return (
    <View style={styles.wrap}>
      {steps.map((step, index) => {
        const done = index < current;
        const active = index === current;
        const isFailed = failed && active;
        return (
          <View key={step} style={styles.row}>
            <View style={styles.rail}>
              <View
                style={[
                  styles.dot,
                  done && styles.dotDone,
                  active && styles.dotActive,
                  isFailed && styles.dotFailed,
                ]}
              >
                {done ? (
                  <Ionicons name="checkmark" size={12} color={colors.cream} />
                ) : isFailed ? (
                  <Ionicons name="close" size={12} color={colors.cream} />
                ) : (
                  <Text style={[styles.dotText, active && styles.dotTextActive]}>{index + 1}</Text>
                )}
              </View>
              {index < steps.length - 1 ? (
                <View style={[styles.line, done && styles.lineDone]} />
              ) : null}
            </View>
            <View style={styles.labelWrap}>
              <Text style={[styles.label, (done || active) && styles.labelStrong, isFailed && styles.labelFailed]}>
                {step}
              </Text>
              {active && !isFailed ? <Text style={styles.caption}>In progress…</Text> : null}
              {isFailed ? <Text style={[styles.caption, styles.captionFailed]}>Stopped here</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 0,
  },
  row: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  rail: {
    alignItems: 'center',
    width: 24,
  },
  dot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dotDone: {
    backgroundColor: colors.sage,
    borderColor: colors.sage,
  },
  dotActive: {
    backgroundColor: colors.deep,
    borderColor: colors.deep,
  },
  dotFailed: {
    backgroundColor: colors.danger,
    borderColor: colors.danger,
  },
  dotText: {
    ...text.tiny,
    fontSize: 11,
    fontFamily: fonts.sansBold,
    color: colors.muted,
  },
  dotTextActive: {
    color: colors.cream,
  },
  line: {
    width: 1.5,
    flex: 1,
    minHeight: 18,
    backgroundColor: colors.border,
  },
  lineDone: {
    backgroundColor: colors.sage,
  },
  labelWrap: {
    flex: 1,
    paddingBottom: spacing.lg,
    paddingTop: 2,
  },
  label: {
    ...text.small,
    color: colors.faint,
    fontFamily: fonts.sansSemi,
  },
  labelStrong: {
    color: colors.ink,
  },
  labelFailed: {
    color: colors.danger,
  },
  caption: {
    ...text.tiny,
    color: colors.muted,
    marginTop: 2,
  },
  captionFailed: {
    color: colors.danger,
  },
});
