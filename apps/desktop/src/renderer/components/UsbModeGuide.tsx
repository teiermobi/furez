import type { ReactNode } from 'react';
import { Icon } from './icons';

/*
 * Where the X-E5 keeps its connection mode, in the camera's own words. Labels and order are from the X-E5 manual
 * (German edition, pages xi and 286; English edition, "Network/USB Setting Menus"): the network/USB tab is the last
 * tab, after the setup tab, and CONNECTION MODE comes after "Frame.io Camera to Cloud". CONNECTION MODE can neither
 * go into MY MENU (photo and video options only) nor onto an Fn button, so this way is the only one.
 */

/** The two modes this app needs: settings and slots, or the card. */
export type UsbModeTarget = 'settings' | 'cardReader';

const OPTION: Record<UsbModeTarget, { de: string; en: string; done: string }> = {
  settings: {
    de: 'USB RAW-KONV./SICHER.',
    en: 'USB RAW CONV./BACKUP RESTORE',
    done: 'Kabel wieder anstecken. Links oben steht dann „Verbunden“, Rezepte und Slots sind wieder da.',
  },
  cardReader: {
    de: 'USB-KARTENLESER',
    en: 'USB CARD READER',
    done: 'Kabel wieder anstecken. Die Fotos erscheinen dann von selbst.',
  },
};

const TAB = 'NETZWERK/USB-EINSTELLUNG';
const ENTRY = 'VERBINDUNGSMODUS';

/** The way through the camera menu at a glance, the choice at the end set apart. */
export function MenuPath({ target }: { target: UsbModeTarget }) {
  const steps = ['MENU/OK', TAB, ENTRY, OPTION[target].de];
  return (
    <ol aria-label="Weg im Kameramenü" className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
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
  const option = OPTION[target];
  const steps: ReactNode[] = [
    ...(plugged ? ['USB-Kabel abziehen. Solange es steckt, öffnet die Kamera ihr Menü nicht.'] : []),
    <>
      <Key>MENU/OK</Key> drücken, dann die letzte Registerkarte wählen: <Key>{TAB}</Key>, unter EINRICHTUNG.
      Am schnellsten mit dem vorderen Einstellrad.
    </>,
    <>
      <Key>{ENTRY}</Key> öffnen. Der Punkt steht direkt nach „Frame.io Camera to Cloud“.
    </>,
    <>
      <Key>{option.de}</Key> wählen und mit MENU/OK bestätigen.
    </>,
    plugged
      ? option.done
      : 'Kamera per USB-C-Datenkabel an den Mac anschließen und einschalten. Die App erkennt sie von selbst.',
  ];
  return (
    <div className="flex flex-col gap-6 text-left">
      <MenuPath target={target} />
      <ol className="flex flex-col gap-4 text-base text-dim">
        {steps.map((step, index) => (
          // The steps never change order while shown, so their place is their key.
          <Step key={index} number={index + 1}>
            {step}
          </Step>
        ))}
      </ol>
      <p className="text-sm text-faint">
        Kamera auf Englisch: NETWORK/USB SETTING, CONNECTION MODE, {option.en}.
      </p>
    </div>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <span className="font-medium text-chalk">{children}</span>;
}

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className="flex gap-5">
      <span className="w-3 shrink-0 text-faint">{number}</span>
      <span>{children}</span>
    </li>
  );
}
