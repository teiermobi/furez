import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Choice, Toggle } from '../components/Choice';
import { Button, Section, Toolbar } from '../components/ui';
import { ACCENTS } from '../lib/accent';
import { attempt } from '../lib/api';
import { KEYS, useInfo, useSettings } from '../lib/queries';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';

const PLACE = placeOf('settings');

const COLOURS = ACCENTS.map((entry) => ({ value: entry.id, label: entry.name }));

const BRIDGE_NAMES = {
  running: 'Läuft',
  starting: 'Startet …',
  missing: 'Nicht gefunden: das Kamera-Modul fehlt in dieser Installation',
  simulator: 'Simulator',
} as const;

export function SettingsView() {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const accent = useUi((state) => state.accent);
  const setAccent = useUi((state) => state.setAccent);
  const info = useInfo();
  const settings = useSettings();
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);

  const saveKey = async (): Promise<void> => {
    setBusy(true);
    const reply = await attempt('claude.setKey', { key: key.trim() });
    setBusy(false);
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    setKey('');
    await client.invalidateQueries({ queryKey: KEYS.info });
    toast('Schlüssel gespeichert', 'good');
  };
  const clearKey = async (): Promise<void> => {
    const reply = await attempt('claude.clearKey');
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.info });
    toast('Schlüssel entfernt');
  };
  const setUnverified = async (allow: boolean): Promise<void> => {
    const reply = await attempt('settings.set', { allowUnverifiedFirmware: allow });
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    client.setQueryData(KEYS.settings, reply.value);
    await client.invalidateQueries({ queryKey: KEYS.camera });
  };

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={PLACE.name} line={PLACE.line} />
      <div className="scroll-area min-h-0 flex-1">
        <div className="flex max-w-[860px] flex-col gap-14 page pt-4 pb-16">
          <Section title="Akzentfarbe">
            <div className="flex flex-col gap-2">
              <p className="max-w-[64ch] text-base text-dim">
                Dieselben sechs Farben wie in der Kamera, dort unter „Akzentfarbe“.
              </p>
              <Choice label="Akzentfarbe" value={accent} options={COLOURS} onChange={setAccent} />
            </div>
          </Section>

          <Section
            title="Claude"
            aside={
              <span className={`text-base ${info.data?.claudeKey ? 'text-accent' : 'text-faint'}`}>
                {info.data?.claudeKey ? 'Schlüssel hinterlegt' : 'Kein Schlüssel'}
              </span>
            }
          >
            <div className="flex flex-col gap-4 text-base text-dim">
              <p className="max-w-[64ch]">
                Für „Mit Claude verfeinern“ braucht die App Zugang zur Claude API. Ein Claude-Abo (Pro, Max)
                enthält diesen Zugang nicht; er läuft über ein eigenes Konto in der Claude Console und wird
                nach Verbrauch abgerechnet.
              </p>
              <p className="max-w-[64ch]">
                Am einfachsten: im Terminal <code className="font-sans text-chalk">ant auth login</code>{' '}
                ausführen (installieren mit{' '}
                <code className="font-sans text-chalk">brew install anthropics/tap/ant</code>
                ); die App nutzt diese Anmeldung von selbst. Alternativ hier einen API‑Schlüssel von
                platform.claude.com hinterlegen. Er wird mit dem macOS-Schlüsselbund verschlüsselt und
                verlässt den Mac nur in Anfragen an Anthropic.
              </p>
              <div className="flex max-w-[600px] items-center gap-3 pt-1">
                <input
                  type="password"
                  className="field flex-1"
                  placeholder="sk-ant-…"
                  value={key}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="API‑Schlüssel"
                  onChange={(event) => {
                    setKey(event.target.value);
                  }}
                />
                <Button
                  tone="primary"
                  disabled={key.trim().length < 20 || busy}
                  onClick={() => void saveKey()}
                >
                  Speichern
                </Button>
                {info.data?.claudeKey && (
                  <Button tone="quiet" onClick={() => void clearKey()}>
                    Entfernen
                  </Button>
                )}
              </div>
            </div>
          </Section>

          <Section title="Für Fortgeschrittene">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-10">
              <div className="flex flex-col gap-1">
                <span className="text-md font-medium text-plain">Ungeprüfte Firmware zulassen</span>
                <span className="max-w-[58ch] text-base text-dim">
                  Schreibt auch auf Kameras mit einer Firmware, die hier noch nicht erprobt ist. Backup,
                  Rücklesen und automatischer Rückbau bleiben aktiv; das Risiko liegt trotzdem bei dir.
                </span>
              </div>
              <div className="-mt-1">
                <Toggle
                  label="Ungeprüfte Firmware zulassen"
                  checked={settings.data?.allowUnverifiedFirmware === true}
                  disabled={!settings.data}
                  onChange={(allow) => void setUnverified(allow)}
                />
              </div>
            </div>
          </Section>

          <Section title="Über die App">
            <dl className="grid grid-cols-[11rem_1fr] gap-y-2 text-base">
              <dt className="text-plain">Version</dt>
              <dd className="text-dim">{info.data?.version ?? '–'}</dd>
              <dt className="text-plain">Kamera-Modul</dt>
              <dd className="text-dim">{info.data ? BRIDGE_NAMES[info.data.bridge] : '–'}</dd>
            </dl>
            <p className="max-w-[70ch] text-sm text-faint">
              Kein Produkt von Fujifilm. Fujifilm, X-E5 und die Namen der Filmsimulationen sind Marken der
              FUJIFILM Corporation.
            </p>
          </Section>
        </div>
      </div>
    </div>
  );
}
