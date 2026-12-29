/*
 * The one movement of the app: a soft cross-fade, as long as on the camera. Nothing slides, grows or springs. CSS
 * transitions take the same from styles.css.
 */
export const FADE = { duration: 0.18, ease: 'easeInOut' } as const;

/** For whatever comes and goes inside an `AnimatePresence`. */
export const FADING = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, pointerEvents: 'none' },
  transition: FADE,
} as const;
