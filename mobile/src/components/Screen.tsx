import { ReactNode } from 'react';
import { Pressable, ScrollView, StyleProp, StyleSheet, Text, TextStyle, View, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, radii, spacing, text } from '../theme';

interface ScreenProps {
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  right?: ReactNode;
  children: ReactNode;
  scroll?: boolean;
  contentStyle?: StyleProp<ViewStyle>;
  footer?: ReactNode;
  titleStyle?: StyleProp<TextStyle>;
  titleNumberOfLines?: number;
  /**
   * `inline` keeps the title between the back button and the right actions.
   * `stacked` puts the nav row first and lets the title and subtitle use the
   * full content width, which long titles need on narrow phones.
   */
  headerLayout?: 'inline' | 'stacked';
  edges?: Array<'top' | 'right' | 'bottom' | 'left'>;
}

export function Screen({
  title,
  subtitle,
  onBack,
  right,
  children,
  scroll = true,
  contentStyle,
  footer,
  titleStyle,
  titleNumberOfLines,
  headerLayout = 'inline',
  edges = ['top', 'left', 'right'],
}: ScreenProps) {
  const backButton = onBack ? (
    <Pressable
      onPress={onBack}
      style={({ pressed }) => [styles.backWrap, pressed && styles.backPressed]}
      accessibilityRole="button"
      accessibilityLabel="Go back"
      hitSlop={8}
    >
      <Ionicons name="chevron-back" size={20} color={colors.deep} />
    </Pressable>
  ) : null;

  const header = (title || onBack || right) && (
    <View style={[styles.header, headerLayout === 'stacked' && styles.headerStacked]}>
      {headerLayout === 'stacked' ? (
        <>
          {backButton || right ? (
            <View style={styles.navRow}>
              {backButton}
              {right ? <View style={styles.right}>{right}</View> : null}
            </View>
          ) : null}
          <View>
            {title ? (
              <Text
                style={[styles.title, titleStyle]}
                accessibilityRole="header"
                numberOfLines={titleNumberOfLines}
              >
                {title}
              </Text>
            ) : null}
            {subtitle ? <Text style={[styles.subtitle, styles.subtitleStacked]}>{subtitle}</Text> : null}
          </View>
        </>
      ) : (
        <>
          {onBack ? <View style={styles.headerLeft}>{backButton}</View> : null}
          <View style={styles.headerText}>
            {title ? (
              <Text
                style={[styles.title, titleStyle]}
                accessibilityRole="header"
                numberOfLines={titleNumberOfLines}
              >
                {title}
              </Text>
            ) : null}
            {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          </View>
          {right ? <View style={styles.right}>{right}</View> : null}
        </>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.safe} edges={edges}>
      {header}
      {scroll ? (
        <ScrollView
          style={styles.flex}
          contentContainerStyle={[styles.content, contentStyle]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {children}
        </ScrollView>
      ) : (
        <View style={[styles.flex, contentStyle]}>{children}</View>
      )}
      {footer}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
    backgroundColor: colors.cream,
  },
  flex: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    paddingBottom: spacing.lg,
    gap: spacing.md,
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
  },
  headerLeft: {
    paddingTop: 6,
  },
  headerStacked: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: spacing.sm,
    paddingTop: spacing.sm,
    paddingBottom: spacing.md,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 40,
    gap: spacing.md,
  },
  backWrap: {
    width: 40,
    height: 40,
    borderRadius: radii.pill,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backPressed: {
    opacity: 0.7,
    transform: [{ scale: 0.96 }],
  },
  headerText: {
    flex: 1,
  },
  right: {
    paddingTop: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  title: {
    ...text.display,
  },
  subtitle: {
    ...text.small,
    marginTop: 4,
    maxWidth: 330,
    fontSize: 13.5,
    lineHeight: 20,
  },
  subtitleStacked: {
    maxWidth: 520,
  },
  content: {
    paddingHorizontal: spacing.xl,
    paddingBottom: 48,
    paddingTop: spacing.xs,
    width: '100%',
    maxWidth: 620,
    alignSelf: 'center',
  },
});
