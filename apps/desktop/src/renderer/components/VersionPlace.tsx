/** One place a version can be, a row of the camera's menu: where on the left, which on the right. */
export function VersionPlace({
  label,
  value,
  note,
  current,
}: {
  label: string;
  value: string;
  note: string;
  /** It is the newest one there is. */
  current: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-8">
      <dt className="flex min-w-0 flex-col">
        <span className="text-md font-medium text-plain">{label}</span>
        <span className="truncate text-sm text-faint">{note}</span>
      </dt>
      <dd className={`text-lg font-medium ${current ? 'text-accent' : 'text-dim'}`}>{value}</dd>
    </div>
  );
}
