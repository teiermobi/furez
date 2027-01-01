import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { StyleSheet, TextInput, useWindowDimensions, View, type TextInputInstance } from 'react-native';
import { useStrings } from '../state/library';
import { fitting, TITLE } from './layout';
import { Mark } from './Press';
import { COLOR, FADE_MS, FONT, MARGIN, useAccent } from './theme';

const LONGEST_NAME = 60;
const LEAST = 22;
const WIDE_LETTER = 0.62;
/** The mark, and the air behind it: as on the first page. */
const INDENT = 14;

export interface TitleInstance {
  write: () => void;
}

/** The name of a recipe is a title. A tap on it, and it is written right where it stands. */
export function Title({
  ref,
  name,
  fresh,
  top,
  letters,
  onWrite,
  onBegin,
  onName,
}: {
  ref: Ref<TitleInstance>;
  name: string;
  /** A new recipe opens ready to be named. */
  fresh: boolean;
  top: number;
  /** As large as they get. A long name shrinks, up to where it still is a title. */
  letters: number;
  onWrite: (on: boolean) => void;
  /** The first letter is about to change. */
  onBegin: () => void;
  onName: (name: string) => void;
}) {
  const t = useStrings();
  const accent = useAccent();
  const { width } = useWindowDimensions();
  const input = useRef<TextInputInstance>(null);
  /** What stands in the line while it is written: also nothing at all, which no recipe is called. */
  const [text, setText] = useState<string>();
  const begun = useRef(false);
  const write = (): void => {
    input.current?.focus();
  };
  useImperativeHandle(ref, () => ({ write }), []);
  useEffect(() => {
    if (!fresh) return;
    // The page comes first, then the keys.
    const soon = setTimeout(write, FADE_MS);
    return () => {
      clearTimeout(soon);
    };
  }, [fresh]);
  const shown = text ?? name;
  const room = width - 2 * MARGIN - INDENT;
  const fontSize = fitting(shown || t.recipe.untitled, room, letters, LEAST);
  return (
    <View style={[styles.place, { top }]} pointerEvents="box-none">
      <View style={styles.mark} pointerEvents="none">
        <Mark height={32} />
      </View>
      <TextInput
        ref={input}
        value={shown}
        onChangeText={(next) => {
          setText(next);
          if (next.trim() === '' || next === name) return;
          if (!begun.current) onBegin();
          begun.current = true;
          onName(next);
        }}
        onFocus={() => {
          begun.current = false;
          setText(name === t.recipe.untitled ? '' : name);
          onWrite(true);
        }}
        onBlur={() => {
          setText(undefined);
          onWrite(false);
        }}
        accessibilityLabel={t.recipe.name}
        accessibilityHint={t.recipe.rename}
        placeholder={t.recipe.untitled}
        placeholderTextColor={COLOR.faint}
        maxLength={LONGEST_NAME}
        allowFontScaling={false}
        returnKeyType="done"
        autoCorrect={false}
        selectionColor={accent}
        keyboardAppearance="dark"
        style={[
          styles.title,
          { fontSize },
          // While it is written the line has the whole width, so that the caret has somewhere to go. Afterwards only the
          // name itself takes a tap, and never less than it needs: the system measures it a moment too early.
          text === undefined
            ? { minWidth: Math.min(room, WIDE_LETTER * fontSize * shown.length), maxWidth: room }
            : { width: room },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  place: {
    position: 'absolute',
    left: MARGIN,
    right: MARGIN,
    height: TITLE,
    paddingLeft: INDENT,
    alignItems: 'flex-start',
  },
  mark: { position: 'absolute', left: 0, top: 0, bottom: 0, justifyContent: 'center' },
  title: {
    height: TITLE,
    paddingVertical: 0,
    fontFamily: FONT.regular,
    letterSpacing: -0.6,
    color: COLOR.chalk,
  },
});
