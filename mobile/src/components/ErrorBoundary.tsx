import { Component, ErrorInfo, ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii, spacing, fonts, text } from '../theme';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
}

/**
 * Keep a render crash readable instead of leaving only a red box. The stack is
 * also sent to Metro so the failing component can be found from the dev logs.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[Avocado] render error:\n${error.stack ?? error.message}\n${info.componentStack ?? ''}`);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <View style={styles.root}>
        <Text style={styles.eyebrow}>AVOCADO HIT A SNAG</Text>
        <Text style={styles.title}>This screen could not render.</Text>
        <Text style={styles.body}>
          Your data is still on the phone. Reload the app, and if it happens again, the developer
          logs now contain the exact component and stack.
        </Text>
        <View style={styles.detail}>
          <Text style={styles.detailText} selectable>
            {this.state.error.message}
          </Text>
        </View>
        <Pressable style={styles.button} onPress={() => this.setState({ error: null })}>
          <Text style={styles.buttonText}>Try again</Text>
        </Pressable>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.cream,
    justifyContent: 'center',
    padding: spacing.xl,
  },
  eyebrow: {
    ...text.label,
    color: colors.clay,
    marginBottom: spacing.sm,
  },
  title: {
    ...text.title,
    color: colors.deep,
  },
  body: {
    ...text.bodyMuted,
    marginTop: spacing.sm,
  },
  detail: {
    marginTop: spacing.lg,
    padding: spacing.md,
    borderRadius: radii.md,
    backgroundColor: colors.dangerSoft,
    borderWidth: 1,
    borderColor: '#EBC6C0',
  },
  detailText: {
    ...text.mono,
    color: colors.danger,
    fontSize: 12,
  },
  button: {
    marginTop: spacing.lg,
    alignSelf: 'flex-start',
    height: 44,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.pill,
    backgroundColor: colors.deep,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    ...text.small,
    color: colors.cream,
    fontFamily: fonts.sansBold,
  },
});
