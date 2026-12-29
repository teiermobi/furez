import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { CameraView as Camera, SlotTarget } from '../../shared/api';
import { say } from '../../shared/i18n';
import { Note } from '../components/Flow';
import { Icon } from '../components/icons';
import { Marked } from '../components/Marked';
import { ReadAgain, Reading, SlotDetail, SlotHeader, SlotsLayout } from '../components/SlotParts';
import { Button, Empty, TextLink, Toolbar } from '../components/ui';
import { UsbModeGuide } from '../components/UsbModeGuide';
import { attempt, messageOf } from '../lib/api';
import { formatTime } from '../lib/format';
import { strings, useStrings } from '../lib/language';
import { KEYS, useCamera, useInfo } from '../lib/queries';
import { useLastCamera, useSlotContents } from '../lib/slots';
import { nameOf, placeOf } from '../lib/places';
import { useUi } from '../lib/store';

/** Why the camera view shows an earlier reading instead of the camera. */
type Offline = 'unplugged' | 'wrongMode' | 'cardReader';

export function CameraView() {
  const t = useStrings();
  const place = placeOf('camera', t);
  const camera = useCamera();
  const info = useInfo();
  const last = useLastCamera((state) => state.last);
  const view = camera.data ?? undefined;
  const ready = view?.usbModeOk === true;
  const simulator = info.data?.simulator === true;

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={place.name} line={place.line}>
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
          title={camera.isError ? t.camera.moduleRestarts : t.camera.none}
          simulator={simulator}
          failed={camera.isError}
        />
      ) : (
        <Guide
          title={view.cardReader ? t.camera.cardReader(view.model) : t.camera.wrongMode(view.model)}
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
  const { bluetooth } = useStrings().camera;
  const go = useUi((state) => state.go);
  return (
    <Button
      tone="quiet"
      onClick={() => {
        go('bluetooth');
      }}
    >
      <Icon name="bluetooth" size={18} />
      {bluetooth}
    </Button>
  );
}

function BackupButton() {
  const t = useStrings();
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const [busy, setBusy] = useState(false);
  const backup = async (): Promise<void> => {
    setBusy(true);
    const reply = await attempt('camera.backup');
    setBusy(false);
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.backups });
    toast(strings().backups.stored, 'good');
  };
  return (
    <Button tone="quiet" disabled={busy} onClick={() => void backup()}>
      {busy ? t.backups.saving : t.backups.now}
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
  const t = useStrings();
  if (failed) return <Empty title={title}>{t.camera.moduleRestartsText}</Empty>;
  if (simulator && !wrongMode) return <Empty title={title}>{t.camera.simulatorPlug}</Empty>;
  return (
    <div className="scroll-area flex-1">
      <div className="page flex max-w-[790px] flex-col gap-3 pt-8 pb-16">
        <h2 className="text-lg font-medium text-chalk">{title}</h2>
        {cardReader && <CardReaderNote />}
        <div className="flex flex-col gap-6 pt-3">
          <UsbModeGuide target="settings" plugged={wrongMode === true} />
          <p className="text-base text-dim">{simulator ? t.camera.simulatorMode : t.camera.otherApps}</p>
        </div>
      </div>
    </div>
  );
}

/** In the card-reader mode the camera shows its photos, but keeps its settings to itself. */
function CardReaderNote() {
  const t = useStrings();
  const go = useUi((state) => state.go);
  return (
    <p className="max-w-[60ch] text-md text-dim">
      <Marked
        text={t.camera.cardReaderNote(nameOf('shots', t))}
        mark={(name) => (
          <TextLink
            onClick={() => {
              go('shots');
            }}
          >
            {name}
          </TextLink>
        )}
      />
    </p>
  );
}

function Connected({ view, offline }: { view: Camera; offline?: Offline }) {
  const t = useStrings();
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
            {view.unverifiedFirmware && <Note tone="warn">{t.camera.unverified}</Note>}
          </>
        )
      }
      below={<About view={view} />}
    >
      {!support.ok ? (
        <SlotHeader slot={slot}>
          <p className="max-w-[56ch] text-base text-dim">{say(support.reason, t)}</p>
        </SlotHeader>
      ) : !content && offline ? (
        <SlotHeader slot={slot}>
          <p className="max-w-[56ch] text-base text-dim">{t.camera.neverRead(slot)}</p>
        </SlotHeader>
      ) : query.isError && !content ? (
        <SlotHeader slot={slot}>
          <p className="text-base text-warn">{say(query.error.message, t)}</p>
          <Button className="w-fit" onClick={() => void query.refetch()}>
            {t.common.retry}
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
  const { camera } = useStrings();
  return (
    <p className="text-sm text-faint">
      {view.lens ?? camera.noLens}
      <br />
      {camera.firmware(view.firmware)}
      <br />
      {camera.serial(view.serialMasked)}
    </p>
  );
}

/**
 * Unplugged, the camera view keeps the last reading so it can be held against the camera's own menus, which the
 * camera only shows while no cable is in.
 */
function OfflineLine({ offline, model, readAt }: { offline: Offline; model: string; readAt: number }) {
  const t = useStrings();
  const [guide, setGuide] = useState(false);
  const { camera } = t;
  const at = readAt > 0 ? formatTime(readAt, t) : undefined;
  const plugged = offline !== 'unplugged';
  const seen = plugged
    ? at === undefined
      ? camera.seenPlugged
      : camera.seenPluggedAt(at)
    : at === undefined
      ? camera.seenUnplugged
      : camera.seenUnpluggedAt(at);
  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-[80ch] text-base text-dim">
        <span className="text-chalk">{camera.offline[offline](model)}</span> {seen}{' '}
        {plugged && (
          <TextLink
            aria-expanded={guide}
            onClick={() => {
              setGuide((open) => !open);
            }}
          >
            {guide ? camera.guideClose : camera.guideOpen}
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
