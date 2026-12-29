import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StyleSheet, TextInput } from 'react-native';
import Animated, { FadeIn, useSharedValue } from 'react-native-reanimated';
import { fileNameOf, readIncoming, type Incoming } from '../core/importing';
import { LookPhoto } from '../look/LookPhoto';
import { add, library, useStrings } from '../state/library';
import { Button } from '../ui/Press';
import { Passage, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';
import { COLOR, FADE_MS, FONT, LARGEST_TEXT, MARGIN } from '../ui/theme';
import { Txt } from '../ui/Txt';

/** A new recipe: from nothing, from a text someone posted, or from a file. */
export default function Add() {
  const t = useStrings();
  const { file: opened } = useLocalSearchParams<{ file?: string }>();
  const [writing, setWriting] = useState(false);
  const [text, setText] = useState('');
  const [incoming, setIncoming] = useState<Incoming>();
  const [failed, setFailed] = useState(false);

  const readFile = useCallback(
    async (uri: string, name = fileNameOf(uri)): Promise<void> => {
      setFailed(false);
      setWriting(false);
      try {
        const file = new File(uri);
        setIncoming(await readIncoming(library, 'file', name, await file.text(), t));
        // iOS leaves a copy of every opened file with the app.
        if (uri.includes('/Inbox/')) file.delete();
      } catch {
        setFailed(true);
      }
    },
    [t],
  );
  useEffect(() => {
    if (opened) void readFile(opened);
  }, [opened, readFile]);

  const readText = async (next: string): Promise<void> => {
    setText(next);
    setIncoming(next.trim() === '' ? undefined : await readIncoming(library, 'text', '', next, t));
  };
  const pickFile = async (): Promise<void> => {
    const picked = await getDocumentAsync({ type: '*/*', copyToCacheDirectory: true });
    const [asset] = picked.assets ?? [];
    if (asset) await readFile(asset.uri, asset.name);
  };
  const begin = async (): Promise<void> => {
    const recipe = library.create({ name: t.recipe.untitled });
    await add([recipe]);
    router.replace(`/recipe/${recipe.id}`);
  };
  const accept = async (): Promise<void> => {
    await add(incoming?.preview.recipes ?? []);
    // Back to the dial, which now stands on the new recipe.
    router.dismissTo('/');
  };

  const recipes = incoming?.preview.recipes ?? [];
  return (
    <Screen
      back
      title={t.add.title}
      foot={
        recipes.length > 0 && <Button label={t.add.accept(recipes.length)} onPress={() => void accept()} />
      }
    >
      {!writing && !incoming && (
        <>
          <Row label={t.add.blank} leads onPress={() => void begin()} />
          <Row
            label={t.add.text}
            leads
            onPress={() => {
              setFailed(false);
              setWriting(true);
            }}
          />
          <Row label={t.add.file} leads onPress={() => void pickFile()} />
          {failed ? <Passage warn>{t.add.fileFailed}</Passage> : <Passage>{t.add.fileHint}</Passage>}
        </>
      )}
      {writing && (
        <Animated.View entering={FadeIn.duration(FADE_MS)}>
          <Passage>{t.add.textHint}</Passage>
          <TextInput
            value={text}
            onChangeText={(next) => void readText(next)}
            multiline
            autoFocus
            autoCorrect={false}
            autoCapitalize="none"
            scrollEnabled={false}
            accessibilityLabel={t.add.text}
            placeholder={t.add.example}
            placeholderTextColor={COLOR.faint}
            selectionColor={COLOR.chalk}
            keyboardAppearance="dark"
            maxFontSizeMultiplier={LARGEST_TEXT}
            style={styles.input}
          />
        </Animated.View>
      )}
      {incoming && <Found incoming={incoming} />}
    </Screen>
  );
}

function Found({ incoming }: { incoming: Incoming }) {
  const t = useStrings();
  const { preview, unread, error } = incoming;
  const position = useSharedValue(0);
  const first = preview.recipes[0]?.settings;
  const looks = useMemo(() => (first ? [first] : []), [first]);
  if (error !== undefined) return <Passage warn>{error}</Passage>;
  return (
    <Animated.View entering={FadeIn.duration(FADE_MS)}>
      <LookPhoto looks={looks} position={position} style={styles.photo} />
      <Txt kind="small" style={styles.found}>
        {t.add.found(preview.recipes.length)}
      </Txt>
      {preview.recipes.map((recipe) => (
        <Row key={recipe.id} label={recipe.name} value={t.values.films[recipe.settings.filmSimulation]} />
      ))}
      {unread.length > 0 && <Passage>{[t.add.unread(unread.length), ...unread].join('\n')}</Passage>}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  input: {
    fontFamily: FONT.regular,
    fontSize: 17,
    lineHeight: 25,
    minHeight: 132,
    color: COLOR.chalk,
    paddingHorizontal: MARGIN,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
  photo: { height: 220, marginTop: 14 },
  found: { paddingHorizontal: MARGIN, paddingTop: 18, paddingBottom: 4 },
});
