export interface FaceScannerTheme {
  /** Screen background. Also masks the corners around the round preview. */
  background: string;
  text: string;
  mutedText: string;
  /** Progress ring and the current step. */
  accent: string;
  success: string;
  danger: string;
  /** Unfilled ring and upcoming steps. */
  track: string;
  /** Text on accent-coloured buttons. */
  onAccent: string;
  /** Optional font families. Leave undefined to use the system font. */
  fontFamily?: string;
  titleFontFamily?: string;
}

export const lightTheme: FaceScannerTheme = {
  background: '#FAFAFA',
  text: '#111111',
  mutedText: '#5F6368',
  accent: '#2563EB',
  success: '#16A34A',
  danger: '#DC2626',
  track: '#E2E5EA',
  onAccent: '#FFFFFF',
};

export const darkTheme: FaceScannerTheme = {
  background: '#0A0A0A',
  text: '#FFFFFF',
  mutedText: '#A3A3A3',
  accent: '#60A5FA',
  success: '#22C55E',
  danger: '#F87171',
  track: '#2A2A2A',
  onAccent: '#0A0A0A',
};

export function resolveTheme(
  overrides: Partial<FaceScannerTheme> | undefined,
  preference: 'light' | 'dark' | 'auto',
  system: string | null | undefined,
): FaceScannerTheme {
  const dark = preference === 'dark' || (preference === 'auto' && system === 'dark');
  return { ...(dark ? darkTheme : lightTheme), ...overrides };
}
