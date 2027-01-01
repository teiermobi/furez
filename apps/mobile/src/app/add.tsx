import { getDocumentAsync } from 'expo-document-picker';
import { File } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import { sameSettings, type RecipeSettings } from '@frs/domain';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, TextInput, useWindowDimensions } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { fileNameOf, readIncoming, type Incoming } from '../core/importing';
import { LookPhoto } from '../look/LookPhoto';
import { fadeToLook, useLooks } from '../look/looks';
import { useCollection } from '../state/collection';
import { add, begin, library, useStrings } from '../state/library';
import { CARD_MARGIN, photoStripSize } from '../ui/layout';
import { Button } from '../ui/Press';
import { Group, Passage, Row } from '../ui/Row';
import { Screen } from '../ui/Screen';
import { COLOR, CORNER, FADE_MS, FONT, LARGEST_TEXT, MARGIN } from '../ui/theme';
import { Txt } from '../ui/Txt';

/** Another recipe: from the collection, a new one, or one from elsewhere, be it a text someone posted or a file. */
export default function Add() {
  const t = useStrings();
  const { file: opened } = useLocalSearchParams<{ file?: string }>();
  const news = useCollection((state) => state.fresh.length > 0);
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
  const accept = async (): Promise<void> => {
    const [only, ...others] = incoming?.preview.recipes ?? [];
    if (!only) return;
    await add([only, ...others]);
    // One recipe opens, as a new one does. Of several the photo shows the first.
    if (others.length === 0) router.replace(`/recipe/${only.id}`);
    else router.dismissTo('/');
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
          <Group>
            <Row
              label={t.collection.title}
              hint={news ? t.collection.news : undefined}
              news={news}
              leads
              onPress={() => {
                router.replace('/collection');
              }}
            />
            <Row
              label={t.recipe.untitled}
              leads
              onPress={() => {
                router.replace(`/recipe/${begin().id}`);
              }}
            />
            <Row
              label={t.add.text}
              leads
              onPress={() => {
                setFailed(false);
                setWriting(true);
              }}
            />
            <Row label={t.add.file} leads onPress={() => void pickFile()} />
          </Group>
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
      {incoming && <Found incoming={incoming} typing={writing} />}
    </Screen>
  );
}

function Found({ incoming, typing }: { incoming: Incoming; typing: boolean }) {
  const t = useStrings();
  const { preview, unread, error } = incoming;
  const [first] = preview.recipes;
  if (error !== undefined) return <Passage warn>{error}</Passage>;
  const photo = first && <FirstLook settings={first.settings} />;
  return (
    <Animated.View entering={FadeIn.duration(FADE_MS)}>
      {!typing && photo}
      <Txt kind="small" style={styles.found}>
        {t.add.found(preview.recipes.length)}
      </Txt>
      <Group>
        {preview.recipes.map((recipe) => (
          <Row key={recipe.id} label={recipe.name} value={t.values.films[recipe.settings.filmSimulation]} />
        ))}
      </Group>
      {unread.length > 0 && <Passage>{[t.add.unread(unread.length), ...unread].join('\n')}</Passage>}
      {/* Over the keyboard there is room for words, not for a photo. */}
      {typing && photo}
    </Animated.View>
  );
}

/** The first of the recipes on the photo. While someone types, it follows softly. */
function FirstLook({ settings }: { settings: RecipeSettings }) {
  const looks = useLooks(settings);
  const shown = useRef(settings);
  useEffect(() => {
    if (sameSettings(shown.current, settings)) return;
    shown.current = settings;
    fadeToLook(looks, settings);
  }, [settings, looks]);
  return <LookPhoto looks={looks} size={photoStripSize(useWindowDimensions())} style={styles.photo} />;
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
  photo: {
    marginTop: 14,
    marginHorizontal: CARD_MARGIN,
    borderRadius: CORNER.bar,
    borderCurve: 'continuous',
  },
  found: { paddingHorizontal: MARGIN, paddingTop: 18, paddingBottom: 4 },
});
