import { cameraSlotName, sameSettings, type Recipe } from '@frs/domain';
import type { Preferences } from './stores';

/** Where a recipe lies on the camera, and whether it is another one here since it was sent there. */
export interface SlotPlace {
  slot: string;
  changed: boolean;
}

/**
 * The camera only knows names. What this phone sent itself is remembered with the recipe it came from, so that a new
 * name or a new value here does not lose the slot.
 */
export function placeOf(
  { id, name, settings }: Recipe,
  { onCamera, sent }: Pick<Preferences, 'onCamera' | 'sent'>,
): SlotPlace | undefined {
  const known = (slot: string) => {
    const last = sent[slot];
    return last && last.name === onCamera[slot] ? last : undefined;
  };
  const slots = Object.keys(onCamera);
  const own = slots.find((slot) => known(slot)?.recipe === id);
  if (own) {
    const last = known(own);
    return {
      slot: own,
      changed: last?.name !== cameraSlotName(name) || !sameSettings(last.settings, settings),
    };
  }
  const called = cameraSlotName(name);
  const same = called === '' ? undefined : slots.find((slot) => !known(slot) && onCamera[slot] === called);
  return same === undefined ? undefined : { slot: same, changed: false };
}
