import { useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { describeSettings, FILM_NAMES, SETTING_NAMES, type SettingsPath } from '@frs/domain';
import type { SlotTarget } from '../../shared/api';
import { attempt } from '../lib/api';
import { KEYS, useRecipes } from '../lib/queries';
import { CUSTOM_SLOTS, FS_SLOTS, slotTitle, type SlotContent } from '../lib/slots';
import { nameOf } from '../lib/places';
import { useUi, type WriteWay } from '../lib/store';
import { FilmFrame } from './FilmFrame';
import { Note, Waiting } from './Flow';
import { SampleSwitch } from './SampleSwitch';
import { Button, Crossfade, Mark, Sheet } from './ui';

/*
 * The camera's slots, the same whether they were read over the cable or over Bluetooth: on the left one row per slot,
 * as in the camera's own recipe menu, on the right everything about the one chosen.
 */

/** The group a setting belongs to ("whiteBalance" for its shifts), so a row is marked when any part is unsure. */
const groupOf = (path: SettingsPath): string => path.split('.')[0] ?? path;

/** The slots beside the chosen one; `children` is that one, `below` whatever else is known about the camera. */
export function SlotsLayout({
  contents,
  reading,
  offline = false,
  above,
  below,
  children,
}: {
  contents: ReadonlyMap<SlotTarget, SlotContent>;
  reading: (slot: SlotTarget) => boolean;
  /** Shows an earlier reading. */
  offline?: boolean;
  above?: ReactNode;
  below?: ReactNode;
  children: ReactNode;
}) {
  const slot = useUi((state) => state.slot);
  const row = (target: SlotTarget) => (
    <SlotRow
      key={target}
      slot={target}
      entry={contents.get(target)}
      missing={reading(target) ? 'Lese …' : offline ? 'Nicht gelesen' : 'Nicht lesbar'}
    />
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {above && <div className="shrink-0 px-10 pb-6">{above}</div>}
      <div className="flex min-h-0 flex-1">
        <aside
          className="scroll-area between flex w-[clamp(300px,28vw,360px)] shrink-0 flex-col gap-6 pr-4 pb-8 pl-10"
          aria-label="Auf der Kamera"
        >
          <SlotGroup title="Filmsimulations-Rad">{FS_SLOTS.map(row)}</SlotGroup>
          <SlotGroup title="Eigene Einstellungen">{CUSTOM_SLOTS.map(row)}</SlotGroup>
          {below}
        </aside>
        <div className="scroll-area @container min-w-0 flex-1 pr-[30px] pb-16 pl-6">
          <Crossfade id={slot}>{children}</Crossfade>
        </div>
      </div>
    </div>
  );
}

function SlotGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="pb-1 text-sm text-faint">{title}</h2>
      <ul>{children}</ul>
    </div>
  );
}

/** One slot as a row of the camera's menu: where it is on the left, what it holds on the right. */
function SlotRow({
  slot: target,
  entry,
  missing,
}: {
  slot: SlotTarget;
  entry: SlotContent | undefined;
  missing: string;
}) {
  const slot = useUi((state) => state.slot);
  const pointAt = useUi((state) => state.pointAt);
  const active = target === slot;
  const title = entry ? slotTitle(entry) : missing;
  return (
    <li>
      <button
        type="button"
        onClick={() => {
          pointAt(target);
        }}
        aria-current={active ? 'true' : undefined}
        title={entry ? `${target}: ${title}` : target}
        className="group relative flex h-10 w-full [@media(max-height:760px)]:h-[34px] items-center gap-4 pl-[13px] text-left"
      >
        <Mark on={active} />
        <span
          className={`shrink-0 text-md font-medium transition-colors ${active ? 'text-chalk' : 'text-plain group-hover:text-chalk'}`}
        >
          {target}
        </span>
        <span
          className={`ml-auto min-w-0 truncate text-base transition-colors ${active ? 'text-accent' : entry ? 'text-dim group-hover:text-plain' : 'text-faint'}`}
        >
          {title}
        </span>
      </button>
    </li>
  );
}

export function SlotHeader({
  slot,
  name,
  children,
}: {
  slot: SlotTarget;
  name?: string;
  children?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      <h2 className="flex min-w-0 items-baseline gap-3.5 text-xl font-medium">
        <span className="shrink-0 text-accent">{slot}</span>
        {name !== undefined && <span className="truncate text-chalk">{name}</span>}
      </h2>
      {children}
    </div>
  );
}

/** Reads the slots again, for when something was changed on the camera itself. */
export function ReadAgain({ busy, onRead }: { busy: boolean; onRead: () => void }) {
  return (
    <Button tone="quiet" disabled={busy} onClick={onRead}>
      {busy ? 'Lese …' : 'Neu lesen'}
    </Button>
  );
}

export function Reading() {
  return <Waiting>Lese die Kamera …</Waiting>;
}

export function SlotDetail({
  slot,
  content,
  offline,
  way = 'usb',
}: {
  slot: SlotTarget;
  content: SlotContent;
  offline: boolean;
  /** How a recipe gets there. */
  way?: WriteWay;
}) {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const select = useUi((state) => state.select);
  const go = useUi((state) => state.go);
  const [choosing, setChoosing] = useState(false);
  const rows = describeSettings(content.settings);
  const unsureGroups = new Set(content.uncertain.map(groupOf));
  const own = content.name?.trim() ?? '';
  const name = slotTitle(content);

  const keep = async (): Promise<void> => {
    const reply = await attempt('library.fromSlot', {
      name: own === '' ? `${slot} von der Kamera` : own,
      settings: content.settings,
      slot,
    });
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    select(reply.value.id);
    toast(`„${reply.value.name}“ liegt jetzt in „${nameOf('library')}“`, 'good');
    go('library');
  };
  const open = (id: string): void => {
    select(id);
    go('library');
  };

  return (
    <SlotHeader slot={slot} name={name}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-2">
        {!offline && (
          <Button
            tone="primary"
            onClick={() => {
              setChoosing(true);
            }}
          >
            Rezept nach {slot} übertragen
          </Button>
        )}
        {content.match ? (
          <Button
            tone={offline ? 'plain' : 'quiet'}
            onClick={() => {
              if (content.match) open(content.match.id);
            }}
          >
            Rezept öffnen
          </Button>
        ) : (
          <Button tone={offline ? 'plain' : 'quiet'} onClick={() => void keep()}>
            Rezept speichern
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 items-start gap-x-14 gap-y-8 pt-3 @min-[820px]:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        <div className="flex max-w-[600px] flex-col gap-2 @min-[820px]:order-last">
          <FilmFrame
            settings={content.settings}
            title={`${slot}: ${FILM_NAMES[content.settings.filmSimulation]}`}
            className="block aspect-[3/2] w-full"
          />
          <SampleSwitch />
        </div>
        <dl className="flex max-w-[600px] flex-col">
          {rows.map((row) => {
            const unsure = unsureGroups.has(groupOf(row.path));
            return (
              <div key={row.path} className="flex items-baseline justify-between gap-6 py-1.5 text-base">
                <dt className="text-plain">{row.label}</dt>
                <dd className={`text-right whitespace-nowrap ${unsure ? 'text-warn' : 'text-dim'}`}>
                  {row.value}
                </dd>
              </div>
            );
          })}
        </dl>
      </div>

      {(content.uncertain.length > 0 || content.issues.length > 0) && (
        <div className="flex flex-col gap-3">
          {content.uncertain.length > 0 && (
            <Note>
              <span className="text-warn">
                Unsicher: {content.uncertain.map((path) => SETTING_NAMES[path]).join(', ')}.
              </span>{' '}
              {slot.startsWith('FS')
                ? 'Wo diese Werte im FS-Slot liegen, ist für die X-E5 noch nicht bestätigt; die Anzeige kann daneben liegen, und beim Übertragen bleiben sie, wie sie sind.'
                : 'Wo die Kamera diese Werte ablegt, ist über Bluetooth noch nicht belegt; die Anzeige kann daneben liegen. Jedes Übertragen über das Kabel belegt mehr davon.'}
            </Note>
          )}
          {content.issues.map((issue, index) => (
            <Note key={index}>{issue.message}</Note>
          ))}
        </div>
      )}

      <RecipeChooser
        slot={slot}
        way={way}
        open={choosing}
        onClose={() => {
          setChoosing(false);
        }}
      />
    </SlotHeader>
  );
}

function RecipeChooser({
  slot,
  way,
  open,
  onClose,
}: {
  slot: SlotTarget;
  way: WriteWay;
  open: boolean;
  onClose: () => void;
}) {
  const recipes = useRecipes();
  const startWrite = useUi((state) => state.startWrite);
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Welches Rezept nach ${slot}?`}
      subtitle="Im nächsten Schritt siehst du, was sich ändert. Übertragen wird erst nach deiner Bestätigung."
      width={680}
    >
      <ul className="flex flex-col">
        {recipes.data?.map((recipe) => (
          <li key={recipe.id}>
            <button
              type="button"
              onClick={() => {
                onClose();
                startWrite(slot, recipe.id, way);
              }}
              className="group flex h-11 w-full items-center gap-6 pl-[11px] text-left -outline-offset-2"
            >
              <span className="relative min-w-0 truncate text-md font-medium text-plain transition-colors group-hover:text-chalk group-focus-visible:text-chalk">
                {recipe.name}
              </span>
              <span className="ml-auto shrink-0 text-base text-dim transition-colors group-hover:text-accent group-focus-visible:text-accent">
                {FILM_NAMES[recipe.settings.filmSimulation]}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
