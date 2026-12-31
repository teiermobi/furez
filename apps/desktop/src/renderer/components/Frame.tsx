import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { BluetoothStatus } from '../../shared/api';
import { call } from '../lib/api';
import { useStrings } from '../lib/language';
import { useFirmware } from '../lib/firmware';
import { KEYS, useCamera, useCollection, useInfo, useInterfaceNews, useWireless } from '../lib/queries';
import { nameOf, PLACE_GROUPS, placeForKey } from '../lib/places';
import { useRememberCamera } from '../lib/slots';
import { useUi, type View } from '../lib/store';
import { FurezMark, Icon, PLACE_ICONS } from './icons';
import { Mark } from './ui';

/*
 * The sidebar is the camera's menu beside the page: the mark on top, then one row per place with its icon, the one you
 * are in with the upright mark and its icon in the accent colour. Marks, icons and words each keep one column.
 */

type Lamp = 'connected' | 'attention' | 'off';

const LAMPS: Record<Lamp, string> = {
  connected: 'bg-accent',
  attention: 'bg-warn',
  off: 'border border-faint',
};

/** The camera that is there, in words. A click opens what is on it. */
function CameraStatus() {
  const t = useStrings();
  const camera = useCamera();
  const info = useInfo();
  const go = useUi((state) => state.go);
  // Only while its view is open is the state of the wireless link known to be current.
  const inBluetooth = useUi((state) => state.view === 'bluetooth');
  const wireless = useQuery<BluetoothStatus>({
    queryKey: KEYS.bluetooth,
    queryFn: () => call('bluetooth.status'),
    enabled: false,
  }).data?.camera;
  const photos = useWireless().stage;
  const view = camera.data ?? undefined;
  const simulator = info.data?.simulator === true;
  useRememberCamera();

  let lamp: Lamp = 'off';
  let title = t.status.none;
  let detail = simulator ? t.status.simulator : t.status.plugIn;
  if (camera.isError) {
    lamp = 'attention';
    title = t.status.module;
    detail = t.status.restarting;
  } else if (view) {
    // The card-reader mode is chosen on purpose, to look at photos; only other modes are a mistake.
    lamp = view.usbModeOk || view.cardReader ? 'connected' : 'attention';
    title = `Fujifilm ${view.model}`;
    detail = view.usbModeOk
      ? simulator
        ? t.status.simulated
        : t.status.connected
      : view.cardReader
        ? t.status.cardReader
        : t.status.wrongMode;
  } else if (photos === 'open') {
    lamp = 'connected';
    title = 'Fujifilm X-E5';
    detail = t.status.overWifi;
  } else if (inBluetooth && wireless) {
    lamp = 'connected';
    title = `Fujifilm ${wireless.model}`;
    detail = t.status.overBluetooth;
  }

  return (
    <button
      type="button"
      onClick={() => {
        go('camera');
      }}
      aria-label={t.status.label(title, detail)}
      className="group no-drag flex flex-col pr-4 pl-7 text-left"
    >
      <span
        className={`truncate text-base font-medium transition-colors ${lamp === 'off' ? 'text-dim group-hover:text-chalk' : 'text-chalk'}`}
      >
        {title}
      </span>
      <span
        className={`flex items-center gap-2 truncate text-sm transition-colors ${lamp === 'attention' ? 'text-warn' : 'text-faint group-hover:text-dim'}`}
      >
        <span aria-hidden className={`size-1.5 shrink-0 rounded-full ${LAMPS[lamp]}`} />
        {detail}
      </span>
    </button>
  );
}

function Place({
  view,
  label,
  active,
  news,
  onGo,
}: {
  view: View;
  label: string;
  active: boolean;
  /** What is new there, in words; the eye gets a dot. */
  news?: string | undefined;
  onGo: (view: View) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => {
        onGo(view);
      }}
      aria-current={active ? 'page' : undefined}
      className={`group relative flex h-11 items-center gap-3.5 pr-4 pl-7 text-left text-base font-medium whitespace-nowrap transition-colors -outline-offset-2 ${active ? 'text-chalk' : 'text-dim hover:text-chalk'}`}
    >
      <Mark on={active} className="left-4 h-5" />
      <Icon
        name={PLACE_ICONS[view]}
        size={24}
        className={`transition-colors ${active ? 'text-accent' : 'text-faint group-hover:text-plain'}`}
      />
      <span className="flex items-center gap-2">
        {label}
        {news !== undefined && (
          <>
            <span aria-hidden className="size-1.5 rounded-full bg-accent" />
            <span className="sr-only">, {news}</span>
          </>
        )}
      </span>
    </button>
  );
}

export function Sidebar() {
  const t = useStrings();
  const view = useUi((state) => state.view);
  const go = useUi((state) => state.go);
  const here = view === 'bluetooth' ? 'camera' : view;
  const recipes = useCollection().data;
  const version = useInterfaceNews().data;
  const { fits } = useFirmware();
  const news: Partial<Record<View, string>> = {
    ...(recipes?.fresh.length ? { collection: t.collection.news } : {}),
    // The dot stays until the camera has it, not only until somebody has read about it.
    ...(fits && version != null && version.version !== null
      ? { interface: t.interface.news(version.version) }
      : {}),
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
      const target = placeForKey(event.key);
      if (!target) return;
      event.preventDefault();
      go(target);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [go]);

  return (
    <nav
      className="drag flex w-[clamp(248px,21.3vw,264px)] shrink-0 flex-col pt-[60px] pb-5"
      aria-label={t.places.label}
    >
      <FurezMark className="mb-6 ml-7 h-9 w-auto shrink-0 self-start text-chalk" />
      <CameraStatus />
      <div className="no-drag mt-8 flex flex-col gap-6">
        {PLACE_GROUPS.map((group) => (
          <div key={group.id} role="group" aria-labelledby={`places-${group.id}`}>
            <h2 id={`places-${group.id}`} className="pb-1.5 pl-7 text-sm text-faint">
              {t.places[group.id]}
            </h2>
            <div className="flex flex-col">
              {group.views.map((place) => (
                <Place
                  key={place}
                  view={place}
                  label={nameOf(place, t)}
                  active={here === place}
                  news={news[place]}
                  onGo={go}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="no-drag mt-auto flex flex-col">
        <Place view="settings" label={nameOf('settings', t)} active={here === 'settings'} onGo={go} />
      </div>
    </nav>
  );
}
