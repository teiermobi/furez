import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CameraView as Camera, SlotTarget } from '../../shared/api';
import { Note } from '../components/Flow';
import { Icon } from '../components/icons';
import { ReadAgain, Reading, SlotDetail, SlotHeader, SlotsLayout } from '../components/SlotParts';
import { Button, Empty, TextLink, Toolbar } from '../components/ui';
import { UsbModeGuide } from '../components/UsbModeGuide';
import { attempt } from '../lib/api';
import { KEYS, useCamera, useInfo } from '../lib/queries';
import { useLastCamera, useSlotContents } from '../lib/slots';
import { nameOf, placeOf } from '../lib/places';
import { BLUETOOTH_NAME, useUi } from '../lib/store';

const PLACE = placeOf('camera');

const TIME = new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });

/** Why the camera view shows an earlier reading instead of the camera. */
type Offline = 'unplugged' | 'wrongMode' | 'cardReader';

export function CameraView() {
  const camera = useCamera();
  const info = useInfo();
  const last = useLastCamera((state) => state.last);
  const view = camera.data ?? undefined;
  const ready = view?.usbModeOk === true;
  const simulator = info.data?.simulator === true;

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={PLACE.name} line={PLACE.line}>
        {ready && <ReadButton view={view} />}
        <BluetoothButton />
        {ready && <BackupButton />}
      </Toolbar>
      {ready ? (
        <Connected view={view} />
      ) : last ? (
        <Connected view={last} offline={!view ? 'unplugged' : view.cardReader ? 'cardReader' : 'wrongMode'} />
      ) : !view ? (
        <Guide
          title={camera.isError ? 'Das Kamera-Modul startet neu' : 'Keine Kamera verbunden'}
          simulator={simulator}
          failed={camera.isError}
        />
      ) : (
        <Guide
          title={
            view.cardReader
              ? `Die ${view.model} ist im Kartenleser-Modus`
              : `Die ${view.model} steht im falschen USB-Modus`
          }
          simulator={simulator}
          wrongMode
          cardReader={view.cardReader}
        />
      )}
    </div>
  );
}

function ReadButton({ view }: { view: Camera }) {
  const { fs, custom } = useSlotContents(view);
  return (
    <ReadAgain
      busy={fs.isFetching || custom.isFetching}
      onRead={() => {
        if (view.fsSlots.ok) void fs.refetch();
        if (view.customSlots.ok) void custom.refetch();
      }}
    />
  );
}

/** The way without a cable, for as long as it is on trial a quiet one. */
function BluetoothButton() {
  const go = useUi((state) => state.go);
  return (
    <Button
      tone="quiet"
      onClick={() => {
        go('bluetooth');
      }}
    >
      <Icon name="bluetooth" size={18} />
      {BLUETOOTH_NAME}
    </Button>
  );
}

function BackupButton() {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const [busy, setBusy] = useState(false);
  const backup = async (): Promise<void> => {
    setBusy(true);
    const reply = await attempt('camera.backup');
    setBusy(false);
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.backups });
    toast('Backup gesichert', 'good');
  };
  return (
    <Button tone="quiet" disabled={busy} onClick={() => void backup()}>
      {busy ? 'Sichere …' : 'Jetzt sichern'}
    </Button>
  );
}

/** What to do when there is no usable camera: three steps, in the camera's own words. */
function Guide({
  title,
  simulator,
  failed,
  wrongMode,
  cardReader,
}: {
  title: string;
  simulator: boolean;
  failed?: boolean;
  wrongMode?: boolean;
  cardReader?: boolean;
}) {
  if (failed)
    return (
      <Empty title={title}>
        Die Verbindung zur Kamera wird gerade neu aufgebaut. Das dauert ein paar Sekunden.
      </Empty>
    );
  if (simulator && !wrongMode)
    return (
      <Empty title={title}>
        Die App läuft im Simulator. Im Menü Simulator lässt sich eine Kamera einstecken.
      </Empty>
    );
  return (
    <div className="scroll-area flex-1">
      <div className="page flex max-w-[790px] flex-col gap-3 pt-8 pb-16">
        <h2 className="text-lg font-medium text-chalk">{title}</h2>
        {cardReader && <CardReaderNote />}
        <div className="flex flex-col gap-6 pt-3">
          <UsbModeGuide target="settings" plugged={wrongMode === true} />
          <p className="text-base text-dim">
            {simulator
              ? 'Die App läuft im Simulator. Im Menü Simulator schaltest du den Kartenleser-Modus wieder aus.'
              : 'FUJIFILM TETHER APP und Fotos sollten dabei geschlossen sein.'}
          </p>
        </div>
      </div>
    </div>
  );
}

/** In the card-reader mode the camera shows its photos, but keeps its settings to itself. */
function CardReaderNote() {
  const go = useUi((state) => state.go);
  return (
    <p className="max-w-[60ch] text-md text-dim">
      So zeigt die Kamera ihre Fotos: Du findest sie unter{' '}
      <TextLink
        onClick={() => {
          go('shots');
        }}
      >
        {nameOf('shots')}
      </TextLink>
      . Rezepte und Slots gibt sie in diesem Modus nicht frei. Für Rezepte stellst du so um:
    </p>
  );
}

function Connected({ view, offline }: { view: Camera; offline?: Offline }) {
  const slot = useUi((state) => state.slot);
  const { contents, fs, custom } = useSlotContents(view, !offline);
  const readAt = Math.max(fs.dataUpdatedAt, custom.dataUpdatedAt);

  const isFs = slot.startsWith('FS');
  const support = isFs ? view.fsSlots : view.customSlots;
  const query = isFs ? fs : custom;
  const content = contents.get(slot);
  const reading = (target: SlotTarget): boolean =>
    !offline && (target.startsWith('FS') ? fs : custom).isPending;

  return (
    <SlotsLayout
      contents={contents}
      reading={reading}
      offline={Boolean(offline)}
      above={
        (offline ?? view.unverifiedFirmware) && (
          <>
            {offline && <OfflineLine offline={offline} model={view.model} readAt={readAt} />}
            {view.unverifiedFirmware && (
              <Note tone="warn">
                Diese Firmware ist nicht geprüft. Geschrieben wird nur, weil du es in den Einstellungen
                erlaubt hast; Backup, Prüfung und Rückbau bleiben aktiv.
              </Note>
            )}
          </>
        )
      }
      below={<About view={view} />}
    >
      {!support.ok ? (
        <SlotHeader slot={slot}>
          <p className="max-w-[56ch] text-base text-dim">{support.reason}</p>
        </SlotHeader>
      ) : !content && offline ? (
        <SlotHeader slot={slot}>
          <p className="max-w-[56ch] text-base text-dim">
            {slot} wurde nicht gelesen, solange die Kamera verbunden war.
          </p>
        </SlotHeader>
      ) : query.isError && !content ? (
        <SlotHeader slot={slot}>
          <p className="text-base text-warn">{query.error.message}</p>
          <Button className="w-fit" onClick={() => void query.refetch()}>
            Erneut lesen
          </Button>
        </SlotHeader>
      ) : !content ? (
        <SlotHeader slot={slot}>
          <Reading />
        </SlotHeader>
      ) : (
        <SlotDetail slot={slot} content={content} offline={Boolean(offline)} />
      )}
    </SlotsLayout>
  );
}

/** Which camera this is, for whoever wants to know. */
function About({ view }: { view: Camera }) {
  return (
    <p className="text-sm text-faint">
      {view.lens ?? 'Objektiv nicht erkannt'}
      <br />
      Firmware {view.firmware}
      <br />
      Seriennummer {view.serialMasked}
    </p>
  );
}

/**
 * Unplugged, the camera view keeps the last reading so it can be held against the camera's own menus, which the
 * camera only shows while no cable is in.
 */
function OfflineLine({ offline, model, readAt }: { offline: Offline; model: string; readAt: number }) {
  const [guide, setGuide] = useState(false);
  const when = readAt > 0 ? ` um ${TIME.format(readAt)}` : '';
  const plugged = offline !== 'unplugged';
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-[80ch] text-base text-dim">
        <span className="text-chalk">
          {offline === 'unplugged'
            ? `${model} nicht verbunden.`
            : offline === 'cardReader'
              ? `${model} im Kartenleser-Modus.`
              : `${model} im falschen USB-Modus.`}
        </span>{' '}
        {plugged
          ? `Du siehst, was${when} gelesen wurde. Für Rezepte an der Kamera umstellen.`
          : `Du siehst, was${when} aus der Kamera gelesen wurde. Zum Übertragen wieder anstecken.`}{' '}
        {plugged && (
          <TextLink
            aria-expanded={guide}
            onClick={() => {
              setGuide((open) => !open);
            }}
          >
            {guide ? 'Anleitung schließen' : 'So stellst du um'}
          </TextLink>
        )}
      </p>
      {plugged && guide && (
        <div className="max-w-[680px] pb-4">
          <UsbModeGuide target="settings" plugged />
        </div>
      )}
    </div>
  );
}
