import { Platform, TextStyle, ViewStyle } from 'react-native';

/**
 * Soft avocado palette. Cream paper, deep grove green, sage leaves,
 * a little gold for attention and clay for warmth.
 */
export const colors = {
  cream: '#F6F2E5',
  creamDeep: '#EDE6D2',
  deep: '#173325',
  deepSoft: '#2A4C37',
  sage: '#9CB894',
  sageSoft: '#E7EDDD',
  sageLine: '#C9D8BE',
  gold: '#D7A03A',
  goldSoft: '#F8EDD3',
  clay: '#B4664A',
  claySoft: '#F5E4DB',
  ink: '#16271D',
  muted: '#5A6A5E',
  faint: '#647268',
  surface: '#FFFCF3',
  surfaceAlt: '#FBF7EB',
  border: '#E4DDC9',
  borderStrong: '#D2C9B2',
  danger: '#AE4239',
  dangerSoft: '#F8E4E0',
  white: '#FFFFFF',
  overlay: 'rgba(20, 36, 26, 0.42)',
  success: '#3D7750',
  successSoft: '#E3F0E6',
} as const;

/**
 * Two voices: Fraunces — a soft, slightly wonky serif for display copy —
 * and Instrument Sans for everything the thumb has to read quickly.
 */
export const fonts = {
  serif: 'Fraunces_600SemiBold',
  serifLight: 'Fraunces_400Regular',
  serifItalic: 'Fraunces_500Medium_Italic',
  sans: 'InstrumentSans_400Regular',
  sansMedium: 'InstrumentSans_500Medium',
  sansSemi: 'InstrumentSans_600SemiBold',
  sansBold: 'InstrumentSans_700Bold',
} as const;

export const spacing = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 28,
  xxxl: 40,
} as const;

export const radii = {
  sm: 11,
  md: 15,
  lg: 22,
  xl: 28,
  xxl: 34,
  pill: 999,
} as const;

export const font = {
  display: 33,
  title: 25,
  heading: 19,
  body: 15,
  small: 13,
  tiny: 11.5,
  micro: 11,
} as const;

export const shadow: ViewStyle = Platform.select<ViewStyle>({
  ios: {
    shadowColor: '#1F3B29',
    shadowOpacity: 0.12,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
  },
  android: { elevation: 3 },
  default: {},
});

export const shadowSoft: ViewStyle = Platform.select<ViewStyle>({
  ios: {
    shadowColor: '#1F3B29',
    shadowOpacity: 0.06,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 5 },
  },
  android: { elevation: 1 },
  default: {},
});

export const shadowBar: ViewStyle = Platform.select<ViewStyle>({
  ios: {
    shadowColor: '#1F3B29',
    shadowOpacity: 0.14,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  android: { elevation: 8 },
  default: {},
});

/** Deep grove wash used for the capture hero. */
export const groveGradient = ['#1D402D', '#12291D'] as const;

export const text = {
  display: {
    fontFamily: fonts.serif,
    fontSize: font.display,
    lineHeight: 38,
    color: colors.ink,
    letterSpacing: -0.5,
  } satisfies TextStyle,
  title: {
    fontFamily: fonts.serif,
    fontSize: font.title,
    lineHeight: 31,
    color: colors.ink,
    letterSpacing: -0.3,
  } satisfies TextStyle,
  heading: {
    fontFamily: fonts.sansSemi,
    fontSize: font.heading,
    lineHeight: 25,
    color: colors.ink,
    letterSpacing: -0.15,
  } satisfies TextStyle,
  serifTitle: {
    fontFamily: fonts.serif,
    fontSize: 19,
    lineHeight: 25,
    color: colors.ink,
    letterSpacing: -0.15,
  } satisfies TextStyle,
  body: {
    fontFamily: fonts.sans,
    fontSize: font.body,
    lineHeight: 22,
    color: colors.ink,
  } satisfies TextStyle,
  bodyMuted: {
    fontFamily: fonts.sans,
    fontSize: font.body,
    lineHeight: 22,
    color: colors.muted,
  } satisfies TextStyle,
  small: {
    fontFamily: fonts.sans,
    fontSize: font.small,
    lineHeight: 19,
    color: colors.muted,
  } satisfies TextStyle,
  tiny: {
    fontFamily: fonts.sans,
    fontSize: font.tiny,
    lineHeight: 16,
    color: colors.muted,
    letterSpacing: 0.05,
  } satisfies TextStyle,
  micro: {
    fontFamily: fonts.sans,
    fontSize: font.micro,
    lineHeight: 15,
    color: colors.muted,
    letterSpacing: 0.08,
  } satisfies TextStyle,
  label: {
    fontFamily: fonts.sansSemi,
    fontSize: 11,
    lineHeight: 15,
    color: colors.muted,
    letterSpacing: 1.3,
    textTransform: 'uppercase',
  } satisfies TextStyle,
  mono: {
    fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'monospace' }),
    fontSize: font.small,
    lineHeight: 19,
    color: colors.ink,
  } satisfies TextStyle,
} as const;

export type Tone = 'sage' | 'gold' | 'clay' | 'neutral' | 'danger' | 'deep';

export const toneStyles: Record<Tone, { bg: string; fg: string; border: string }> = {
  sage: { bg: colors.sageSoft, fg: colors.deep, border: colors.sageLine },
  gold: { bg: colors.goldSoft, fg: '#75560F', border: '#EBD5A4' },
  clay: { bg: colors.claySoft, fg: '#84452C', border: '#E8C7B7' },
  neutral: { bg: colors.surfaceAlt, fg: colors.muted, border: colors.border },
  danger: { bg: colors.dangerSoft, fg: colors.danger, border: '#EBC6C0' },
  deep: { bg: colors.deep, fg: colors.cream, border: colors.deep },
};

/** Weight → family, for styles that need a heavier face than their preset. */
export const weight = {
  medium: fonts.sansMedium,
  semibold: fonts.sansSemi,
  bold: fonts.sansBold,
} as const;
