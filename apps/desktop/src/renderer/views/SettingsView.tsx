import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AppSettings } from '../../shared/api';
import { LANGUAGE_CHOICES } from '../../shared/i18n';
import { Choice, Toggle } from '../components/Choice';
import { Marked } from '../components/Marked';
import { Button, Section, Toolbar } from '../components/ui';
import { ACCENTS } from '../lib/accent';
import { attempt, messageOf } from '../lib/api';
import { strings, useStrings } from '../lib/language';
import { KEYS, useInfo, useSettings } from '../lib/queries';
import { placeOf } from '../lib/places';
import { useUi } from '../lib/store';

export function SettingsView() {
  const t = useStrings();
  const words = t.settings;
  const place = placeOf('settings', t);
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
      toast(messageOf(reply.error), 'bad');
      return;
    }
    setKey('');
    await client.invalidateQueries({ queryKey: KEYS.info });
    toast(strings().settings.keySaved, 'good');
  };
  const clearKey = async (): Promise<void> => {
    const reply = await attempt('claude.clearKey');
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.info });
    toast(strings().settings.keyRemoved);
  };
  const change = async (next: Partial<AppSettings>): Promise<void> => {
    if (!settings.data) return;
    const reply = await attempt('settings.set', { ...settings.data, ...next });
    if (!reply.ok) {
      toast(messageOf(reply.error), 'bad');
      return;
    }
    client.setQueryData(KEYS.settings, reply.value);
    await client.invalidateQueries({ queryKey: KEYS.camera });
  };

  return (
    <div className="flex h-full flex-col">
      <Toolbar title={place.name} line={place.line} />
      <div className="scroll-area min-h-0 flex-1">
        <div className="flex max-w-[860px] flex-col gap-14 page pt-4 pb-16">
          <Section title={words.accent}>
            <div className="flex flex-col gap-2">
              <p className="max-w-[64ch] text-base text-dim">{words.accentText}</p>
              <Choice
                label={words.accent}
                value={accent}
                options={ACCENTS.map(({ id }) => ({ value: id, label: words.accents[id] }))}
                onChange={setAccent}
              />
            </div>
          </Section>

          <Section title={words.language}>
            <div className="flex flex-col gap-2">
              <p className="max-w-[64ch] text-base text-dim">{words.languageText}</p>
              <Choice
                label={words.language}
                value={settings.data?.language ?? 'system'}
                options={LANGUAGE_CHOICES.map((value) => ({ value, label: words.languages[value] }))}
                disabled={!settings.data}
                onChange={(language) => void change({ language })}
              />
            </div>
          </Section>

          <Section
            title={words.claude}
            aside={
              <span className={`text-base ${info.data?.claudeKey ? 'text-accent' : 'text-faint'}`}>
                {info.data?.claudeKey ? words.keyStored : words.keyMissing}
              </span>
            }
          >
            <div className="flex flex-col gap-4 text-base text-dim">
              <p className="max-w-[64ch]">{words.claudeText}</p>
              <p className="max-w-[64ch]">
                <Marked
                  text={words.claudeHow('ant auth login', 'brew install anthropics/tap/ant')}
                  mark={(command) => <code className="font-sans text-chalk">{command}</code>}
                />
              </p>
              <div className="flex max-w-[600px] items-center gap-3 pt-1">
                <input
                  type="password"
                  className="field flex-1"
                  placeholder="sk-ant-…"
                  value={key}
                  autoComplete="off"
                  spellCheck={false}
                  aria-label={words.key}
                  onChange={(event) => {
                    setKey(event.target.value);
                  }}
                />
                <Button
                  tone="primary"
                  disabled={key.trim().length < 20 || busy}
                  onClick={() => void saveKey()}
                >
                  {t.common.save}
                </Button>
                {info.data?.claudeKey && (
                  <Button tone="quiet" onClick={() => void clearKey()}>
                    {t.common.remove}
                  </Button>
                )}
              </div>
            </div>
          </Section>

          <Section title={words.advanced}>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-10">
              <div className="flex flex-col gap-1">
                <span className="text-md font-medium text-plain">{words.unverified}</span>
                <span className="max-w-[58ch] text-base text-dim">{words.unverifiedText}</span>
              </div>
              <div className="-mt-1">
                <Toggle
                  label={words.unverified}
                  checked={settings.data?.allowUnverifiedFirmware === true}
                  disabled={!settings.data}
                  onChange={(allow) => void change({ allowUnverifiedFirmware: allow })}
                />
              </div>
            </div>
          </Section>

          <Section title={words.about}>
            <dl className="grid grid-cols-[11rem_1fr] gap-y-2 text-base">
              <dt className="text-plain">{words.version}</dt>
              <dd className="text-dim">{info.data?.version ?? '–'}</dd>
              <dt className="text-plain">{words.module}</dt>
              <dd className="text-dim">{info.data ? words.modules[info.data.bridge] : '–'}</dd>
            </dl>
            <p className="max-w-[70ch] text-sm text-faint">{words.notFuji}</p>
          </Section>
        </div>
      </div>
    </div>
  );
}
