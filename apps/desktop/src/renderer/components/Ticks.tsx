/**
 * The exposure scale of the live view, for anything that lies between two ends: thin quiet lines and one needle in the
 * accent colour. `at` runs from 0 to 1; `zero` marks a middle worth coming back to.
 */
export function Ticks({
  steps,
  at,
  zero,
  strongEvery,
  className = 'h-6',
}: {
  /** Number of intervals between the ticks. */
  steps: number;
  at: number;
  zero?: number;
  /** Every n-th tick a little taller. */
  strongEvery?: number;
  className?: string;
}) {
  return (
    <span aria-hidden className={`relative block w-full ${className}`}>
      {Array.from({ length: steps + 1 }, (_, index) => {
        const here = index / steps;
        const strong =
          (zero !== undefined && Math.abs(here - zero) < 1e-6) ||
          (strongEvery !== undefined && index % strongEvery === 0);
        return (
          <span
            key={index}
            className={`absolute bottom-[15%] w-px -translate-x-1/2 ${strong ? 'h-[52%] bg-faint' : 'h-[34%] bg-line-strong'}`}
            style={{ left: `${here * 100}%` }}
          />
        );
      })}
      <span
        className="absolute inset-y-0 w-[2.5px] -translate-x-1/2 bg-accent"
        style={{ left: `${Math.min(1, Math.max(0, at)) * 100}%` }}
      />
    </span>
  );
}
