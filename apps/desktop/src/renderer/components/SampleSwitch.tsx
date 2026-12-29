import { SAMPLES } from '../lib/photo';
import { useUi } from '../lib/store';
import { Choice } from './Choice';

const OPTIONS = SAMPLES.map((entry) => ({ value: entry.id, label: entry.label }));

/** Which photo the previews show: street, portrait or landscape. Applies to every preview at once. */
export function SampleSwitch({ className = '' }: { className?: string }) {
  const sample = useUi((state) => state.sample);
  const setSample = useUi((state) => state.setSample);
  return (
    <Choice
      label="Vorschaufoto"
      value={sample}
      options={OPTIONS}
      onChange={setSample}
      className={className}
    />
  );
}
