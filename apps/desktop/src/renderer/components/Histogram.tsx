import { memo } from 'react';
import { useStrings } from '../lib/language';

const WIDTH = 256;
const HEIGHT = 72;

/** Luminance histogram of the reference photos: one thin line over its own quiet shape. */
export const Histogram = memo(function Histogram({ bins }: { bins: readonly number[] }) {
  const t = useStrings();
  const peak = Math.max(...bins, 1e-6);
  const step = WIDTH / Math.max(1, bins.length - 1);
  const points = bins.map(
    (value, index) => `${(index * step).toFixed(1)},${(HEIGHT - (value / peak) * (HEIGHT - 4)).toFixed(1)}`,
  );
  const area = `M0,${HEIGHT} L${points.join(' L')} L${WIDTH},${HEIGHT} Z`;
  return (
    <div>
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="block h-[96px] w-full"
        preserveAspectRatio="none"
        role="img"
        aria-label={t.histogram.label}
      >
        <path d={area} className="fill-raised" />
        <path
          d={`M${points.join(' L')}`}
          fill="none"
          className="stroke-dim"
          strokeWidth={1.4}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="mt-2 flex justify-between text-sm text-faint">
        <span>{t.histogram.shadows}</span>
        <span>{t.histogram.midtones}</span>
        <span>{t.histogram.highlights}</span>
      </div>
    </div>
  );
});
