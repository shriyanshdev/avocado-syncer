import { ReactNode, useState } from 'react';
import {
  KeyboardTypeOptions,
  StyleProp,
  StyleSheet,
  Text,
  TextInput,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';

import { colors, font, radii, spacing, fonts, text } from '../theme';

interface FieldProps {
  label?: string;
  value: string;
  onChangeText?: (value: string) => void;
  placeholder?: string;
  hint?: string;
  error?: string | null;
  multiline?: boolean;
  numberOfLines?: number;
  secureTextEntry?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
  autoCorrect?: boolean;
  editable?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  rightLabel?: string;
  onRightPress?: () => void;
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  children?: ReactNode;
  testID?: string;
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  hint,
  error,
  multiline = false,
  numberOfLines = 4,
  secureTextEntry = false,
  keyboardType,
  autoCapitalize = 'sentences',
  autoCorrect = true,
  editable = true,
  autoFocus = false,
  maxLength,
  rightLabel,
  onRightPress,
  style,
  inputStyle,
  children,
  testID,
}: FieldProps) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.wrap, style]}>
      {label || rightLabel ? (
        <View style={styles.labelRow}>
          {label ? <Text style={styles.label}>{label}</Text> : <View />}
          {rightLabel ? (
            <Text style={styles.rightLabel} onPress={onRightPress} suppressHighlighting>
              {rightLabel}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View
        style={[
          styles.inputWrap,
          focused && styles.focused,
          error ? styles.errored : null,
          multiline && styles.multilineWrap,
          !editable && styles.disabled,
        ]}
      >
        <TextInput
          testID={testID}
          accessibilityLabel={label || placeholder}
          accessibilityHint={[hint, error].filter(Boolean).join('. ') || undefined}
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={colors.faint}
          style={[styles.input, multiline && styles.multiline, inputStyle]}
          multiline={multiline}
          numberOfLines={multiline ? numberOfLines : undefined}
          secureTextEntry={secureTextEntry}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={autoCorrect}
          editable={editable}
          autoFocus={autoFocus}
          maxLength={maxLength}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          textAlignVertical={multiline ? 'top' : 'center'}
        />
        {children}
      </View>
      {error ? (
        <Text style={styles.error}>{error}</Text>
      ) : hint ? (
        <Text style={styles.hint}>{hint}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 6,
  },
  labelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  label: {
    ...text.label,
  },
  rightLabel: {
    ...text.tiny,
    color: colors.deep,
    fontFamily: fonts.sansBold,
  },
  inputWrap: {
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
  },
  focused: {
    borderColor: colors.sage,
    backgroundColor: colors.white,
  },
  errored: {
    borderColor: colors.danger,
    backgroundColor: colors.dangerSoft,
  },
  disabled: {
    opacity: 0.6,
  },
  multilineWrap: {
    paddingVertical: spacing.sm + 2,
    alignItems: 'flex-start',
  },
  input: {
    flex: 1,
    paddingVertical: 11,
    fontSize: font.body,
    color: colors.ink,
    lineHeight: 21,
    minHeight: 46,
  },
  multiline: {
    minHeight: 96,
    lineHeight: 22,
  },
  hint: {
    ...text.tiny,
    color: colors.faint,
  },
  error: {
    ...text.tiny,
    color: colors.danger,
    fontFamily: fonts.sansSemi,
  },
});
