import type { ReactNode } from 'react';
import { StyleSheet, Text, type TextProps } from 'react-native';
import { COLOR, FONT, LARGEST_TEXT } from './theme';

const styles = StyleSheet.create({
  title: { fontFamily: FONT.regular, fontSize: 30, lineHeight: 37, letterSpacing: -0.3, color: COLOR.chalk },
  row: { fontFamily: FONT.regular, fontSize: 19, lineHeight: 25, color: COLOR.chalk },
  body: { fontFamily: FONT.regular, fontSize: 17, lineHeight: 25, color: COLOR.plain },
  small: { fontFamily: FONT.regular, fontSize: 15, lineHeight: 21, color: COLOR.dim },
  tab: { fontFamily: FONT.regular, fontSize: 12, lineHeight: 15, color: COLOR.dim },
});

export type TextKind = keyof typeof styles;

export function Txt({
  kind = 'body',
  color,
  style,
  children,
  ...rest
}: TextProps & { kind?: TextKind; color?: string; children: ReactNode }) {
  return (
    <Text
      maxFontSizeMultiplier={LARGEST_TEXT}
      accessibilityRole={kind === 'title' ? 'header' : undefined}
      {...rest}
      style={[styles[kind], color === undefined ? undefined : { color }, style]}
    >
      {children}
    </Text>
  );
}
