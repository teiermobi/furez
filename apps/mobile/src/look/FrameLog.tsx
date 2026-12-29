import { File, Paths } from 'expo-file-system';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useFrameCallback, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

/** Built in only with EXPO_PUBLIC_MEASURE=1. */
export const MEASURING = process.env.EXPO_PUBLIC_MEASURE === '1';

/** About ten minutes at 120 frames a second. */
const MOST = 72_000;

function save(frames: number[]): void {
  const file = new File(Paths.document, 'frames.json');
  file.create({ overwrite: true });
  file.writeSync(JSON.stringify(frames));
}

/**
 * Notes when the UI thread got to each frame, in milliseconds since 1970, and writes it all down once the app leaves the
 * screen. e2e/frames.mjs makes numbers of it. While it runs, the system keeps drawing at the full rate.
 */
export function FrameLog() {
  const frames = useSharedValue<number[]>([]);
  useFrameCallback(() => {
    'worklet';
    frames.modify((all) => {
      'worklet';
      if (all.length < MOST) all.push(Date.now());
      return all;
    }, false);
  });
  useEffect(() => {
    const leaving = AppState.addEventListener('change', (state) => {
      if (state !== 'background') return;
      scheduleOnUI(() => {
        'worklet';
        scheduleOnRN(save, frames.value);
      });
    });
    return () => {
      leaving.remove();
    };
  }, [frames]);
  return null;
}
