import type { Shot } from '@frs/application';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { photoProblemText } from '../core/errors';
import { formatsText, hasBoth, partOf, sizeOf, sizeText, type Part } from '../core/photos';
import { useApp, useStrings } from '../state/library';
import { keepInPhotos, reopenPhotos, sharePhotos, stopFetching, usePhotos } from '../state/photos';
import { GlassButton } from './Glass';
import { GLASS_EDGE } from './Head';
import { Press } from './Press';
import { Sheet } from './Sheet';
import { Working } from './Steps';
import { COLOR, CORNER, FADE_MS, useAccent } from './theme';
import { Txt } from './Txt';

type Action = (shots: readonly Shot[], part: Part) => Promise<void>;
const PARTS: readonly Part[] = ['finished', 'raw', 'both'];

/** What can be done with pictures: into Photos, or to another app. And while they come, how far that is. */
export function PhotoActions({ shots, bottom }: { shots: readonly Shot[]; bottom: number }) {
  const t = useStrings();
  const fetching = usePhotos((state) => state.fetching !== undefined);
  // The connection comes back by itself. That is worth a word only to somebody who waits for a picture.
  const away = usePhotos(
    ({ stage, problem, awaited }) => problem !== undefined || (stage !== 'open' && awaited > 0),
  );
  const notice = useApp((state) => state.notice !== undefined);
  /** The question which files are meant, for pictures that exist as both. */
  const [action, setAction] = useState<Action>();
  const [asking, setAsking] = useState(false);
  const start = (next: Action): void => {
    if (!hasBoth(shots)) {
      void next(shots, 'both');
      return;
    }
    setAction(() => next);
    setAsking(true);
  };
  const sizeAs = (part: Part): string => sizeText(sizeOf(shots.flatMap((shot) => partOf(shot, part))), t);
  return (
    <>
      <View style={[styles.place, { bottom }]} pointerEvents="box-none">
        {away ? (
          <WayBar />
        ) : fetching ? (
          <FetchBar />
        ) : (
          shots.length > 0 &&
          !notice && (
            <Animated.View entering={FadeIn.duration(FADE_MS)} style={styles.buttons}>
              <GlassButton
                words={t.photos.keep}
                label={t.photos.keep}
                onPress={() => {
                  start(keepInPhotos);
                }}
              />
              <GlassButton
                words={t.photos.share}
                label={t.photos.share}
                onPress={() => {
                  start(sharePhotos);
                }}
              />
            </Animated.View>
          )
        )}
      </View>
      <Sheet
        open={asking}
        onClose={() => {
          setAsking(false);
        }}
        choices={PARTS.map((part) => ({
          label: `${formatsText(shots, part)}, ${sizeAs(part)}`,
          run: () => void action?.(shots, part),
        }))}
      />
    </>
  );
}

/** The connection has ended and is coming back, or somebody has to help it. The pictures stay as they are. */
function WayBar() {
  const t = useStrings();
  const accent = useAccent();
  const problem = usePhotos((state) => state.problem);
  const stage = usePhotos((state) => state.stage);
  const todo = stage === 'confirm' ? t.photos.confirmTitle : stage === 'away' ? t.camera.onTitle : undefined;
  const text = problem ? photoProblemText(problem, t) : (todo ?? t.photos.again);
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      style={styles.bar}
      accessibilityLiveRegion="polite"
    >
      {problem === undefined && (
        <View style={styles.sign}>
          <Working />
        </View>
      )}
      <Txt style={styles.text}>{text}</Txt>
      {problem !== undefined && (
        <Press accessibilityLabel={t.photos.reopen} onPress={() => void reopenPhotos()} style={styles.stop}>
          <Txt color={accent}>{t.photos.reopen}</Txt>
        </Press>
      )}
    </Animated.View>
  );
}

/** "2 von 5", and a line that fills. */
function FetchBar() {
  const t = useStrings();
  const accent = useAccent();
  const fetching = usePhotos((state) => state.fetching);
  if (!fetching) return null;
  const { at, count, part, ending } = fetching;
  const text = ending ? t.photos.ending : count > 1 ? t.photos.fetchingOf(at, count) : t.photos.fetching;
  return (
    <Animated.View
      entering={FadeIn.duration(FADE_MS)}
      exiting={FadeOut.duration(FADE_MS)}
      style={styles.bar}
      accessibilityLiveRegion="polite"
    >
      <Txt style={styles.text}>{text}</Txt>
      {!ending && (
        <Press accessibilityLabel={t.common.cancel} onPress={stopFetching} style={styles.stop}>
          <Txt color={accent}>{t.common.cancel}</Txt>
        </Press>
      )}
      <View style={styles.way} accessible={false}>
        <View
          style={[styles.line, { width: `${((at - 1 + part) / count) * 100}%`, backgroundColor: accent }]}
        />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  place: { position: 'absolute', left: GLASS_EDGE, right: GLASS_EDGE },
  buttons: { flexDirection: 'row', justifyContent: 'center', gap: 10 },
  bar: {
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLOR.raised,
    borderRadius: CORNER.bar,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: COLOR.lineStrong,
    paddingLeft: 22,
  },
  sign: { paddingRight: 14 },
  text: { flex: 1, paddingVertical: 12, fontVariant: ['tabular-nums'] },
  stop: { minHeight: 54, justifyContent: 'center', paddingHorizontal: 22 },
  // Where the edge is straight.
  way: { position: 'absolute', left: CORNER.bar, right: CORNER.bar, bottom: 0, height: 2.5 },
  line: { height: 2.5, borderRadius: 1.25 },
});
