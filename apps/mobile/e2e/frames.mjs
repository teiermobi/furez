/*
 * How evenly the app drew while someone used it.
 *
 *   ONLY=testFrames e2e/run.sh <FUREZ.app> <folder> "<simulator>"      with the app built with EXPO_PUBLIC_MEASURE=1
 *   node e2e/frames.mjs <folder>/<simulator>-de
 *
 * The app notes when its UI thread got to every frame (src/look/FrameLog.tsx), the walk says when it did what. A frame
 * counts as late when it came more than half a frame after its time.
 *
 * XCTest looks the app up before every touch and holds up the UI thread for about a quarter of a second. Those frames
 * are in the numbers too: `LATE=value-scale` lists the late frames of one part with their time since it began, so that
 * the ones before a movement can be told from those in it.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

const folder = process.argv[2] ?? '.';
const frames = JSON.parse(readFileSync(path.join(folder, 'frames.json'), 'utf8'));
const parts = [
  ...readFileSync(path.join(folder, 'log.txt'), 'utf8').matchAll(/^FRAMES (\S+) (\d+) (\d+)$/gm),
].map(([, name, from, to]) => ({ name, from: Number(from), to: Number(to) }));

const gaps = (from, to) => {
  const inside = frames.filter((at) => at >= from && at <= to);
  return inside.slice(1).map((at, index) => at - inside[index]);
};
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;
const all = gaps(-Infinity, Infinity).sort((a, b) => a - b);
// The rate of the screen: most frames are exactly one apart.
const frame = at(all, 0.5) < 12 ? 1000 / 120 : 1000 / 60;

console.log(`one frame: ${frame.toFixed(1)} ms`);
console.table(
  Object.fromEntries(
    parts.map(({ name, from, to }) => {
      const sorted = gaps(from, to).sort((a, b) => a - b);
      const mean = sorted.reduce((sum, gap) => sum + gap, 0) / sorted.length;
      return [
        name,
        {
          seconds: ((to - from) / 1000).toFixed(1),
          frames: sorted.length,
          'mean ms': mean.toFixed(1),
          'p95 ms': at(sorted, 0.95),
          'p99 ms': at(sorted, 0.99),
          'longest ms': sorted.at(-1) ?? 0,
          late: sorted.filter((gap) => gap > frame * 1.5).length,
        },
      ];
    }),
  ),
);

const { LATE } = process.env;
for (const { name, from, to } of parts.filter((part) => part.name === LATE)) {
  const inside = frames.filter((at) => at >= from && at <= to);
  const late = inside.slice(1).flatMap((at, index) => {
    const gap = at - inside[index];
    return gap > frame * 1.5 ? [`${((inside[index] - from) / 1000).toFixed(2)} s: ${gap} ms`] : [];
  });
  console.log(`${name}, late frames:\n${late.join('\n')}`);
}
