import type { ReactNode } from 'react';
import { TABLES } from '../../shared/i18n';
import { useStrings } from '../lib/language';
import { Icon } from './icons';
import { Marked } from './Marked';

/*
 * Where the X-E5 keeps its connection mode, in the camera's own words. Labels and order are from the X-E5 manual
 * (German edition, pages xi and 286; English edition, "Network/USB Setting Menus"): the network/USB tab is the last
 * tab, after the setup tab, and CONNECTION MODE comes after "Frame.io Camera to Cloud". CONNECTION MODE can neither
 * go into MY MENU (photo and video options only) nor onto an Fn button, so this way is the only one.
 */

/** The two modes this app needs: settings and slots, or the card. */
export type UsbModeTarget = 'settings' | 'cardReader';

/** The way through the camera menu at a glance, the choice at the end set apart. */
export function MenuPath({ target }: { target: UsbModeTarget }) {
  const { usbMode } = useStrings();
  const steps = ['MENU/OK', usbMode.tab, usbMode.entry, usbMode[target]];
  return (
    <ol aria-label={usbMode.path} className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
      {steps.map((label, index) => {
        const first = index === 0;
        const last = index === steps.length - 1;
        return (
          // The arrow leads into each step, so a wrapped line never ends on an arrow.
          <li key={label} className="flex items-center gap-1.5">
            {!first && <Icon name="next" size={16} className="text-faint" />}
            <span
              className={`text-base font-medium whitespace-nowrap ${last ? 'text-accent' : 'text-chalk'}`}
            >
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * Switching the connection mode, step by step. `plugged`: the camera is on the cable now and has to come off first,
 * because the camera keeps its menu closed while it is connected.
 */
export function UsbModeGuide({ target, plugged }: { target: UsbModeTarget; plugged: boolean }) {
  const t = useStrings();
  const { usbMode } = t;
  // The camera may speak the other language.
  const other = TABLES[t.locale === TABLES.de.locale ? 'en' : 'de'].usbMode;
  const done = target === 'settings' ? usbMode.settingsDone : usbMode.cardReaderDone;
  const steps = [
    ...(plugged ? [usbMode.unplug] : []),
    usbMode.openTab(usbMode.tab),
    usbMode.openEntry(usbMode.entry),
    usbMode.choose(usbMode[target]),
    plugged ? done : usbMode.plugIn,
  ];
  return (
    <div className="flex flex-col gap-6 text-left">
      <MenuPath target={target} />
      <ol className="flex flex-col gap-4 text-base text-dim">
        {steps.map((step, index) => (
          // The steps never change order while shown, so their place is their key.
          <Step key={index} number={index + 1}>
            <Marked text={step} />
          </Step>
        ))}
      </ol>
      <p className="text-sm text-faint">{usbMode.otherLanguage(other.tab, other.entry, other[target])}</p>
    </div>
  );
}

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-5">
      <span className="w-3 shrink-0 text-faint">{number}</span>
      <span>{children}</span>
    </li>
  );
}
