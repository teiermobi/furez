import { useStrings } from '../lib/language';
import { SAMPLES } from '../lib/photo';
import { useUi } from '../lib/store';
import { Choice } from './Choice';

/** Which photo the previews show: street, portrait or landscape. Applies to every preview at once. */
export function SampleSwitch({ className = '' }: { className?: string }) {
  const { photo } = useStrings();
  const sample = useUi((state) => state.sample);
  const setSample = useUi((state) => state.setSample);
  return (
    <Choice
      label={photo.sample}
      value={sample}
      options={SAMPLES.map(({ id }) => ({ value: id, label: photo[id] }))}
      onChange={setSample}
      className={className}
    />
  );
}
