import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { look } from '../state/camera';

/** How often a page looks whether the camera is still there. */
const LOOK_MS = 1500;

/** As long as the page is in front, it knows when the camera has gone. */
export function useWatch(): void {
  useFocusEffect(
    useCallback(() => {
      const timer = setInterval(() => void look(), LOOK_MS);
      return () => {
        clearInterval(timer);
      };
    }, []),
  );
}
