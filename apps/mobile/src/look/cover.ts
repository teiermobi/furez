export interface Focus {
  x: number;
  y: number;
}

/** Where a photo lies when it fills a frame, with the focus as near to the middle as the edges allow. */
export function cover(
  photo: { width: number; height: number },
  frame: { width: number; height: number },
  focus: Focus = { x: 0.5, y: 0.5 },
): { x: number; y: number; width: number; height: number } {
  if (photo.width <= 0 || photo.height <= 0) return { x: 0, y: 0, ...frame };
  const scale = Math.max(frame.width / photo.width, frame.height / photo.height);
  const width = photo.width * scale;
  const height = photo.height * scale;
  const place = (whole: number, seen: number, at: number): number =>
    Math.min(0, Math.max(seen - whole, seen / 2 - whole * at));
  return { x: place(width, frame.width, focus.x), y: place(height, frame.height, focus.y), width, height };
}
