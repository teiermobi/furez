import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { err, ok, type Result } from '@frs/domain';
import { cameraError, type CameraError, type CameraFile, type WirelessPort } from '@frs/application';
import type { WirelessView } from '../shared/api';
import { WirelessMedia } from './wireless-media';

const file = (handle: number): CameraFile => ({ handle, name: `DSCF${handle}.JPG`, size: 10, raw: false });

/** A camera with 95 files, the newest first. */
class Port implements WirelessPort {
  calls: string[] = [];
  opening: Promise<Result<number, CameraError>> = Promise.resolve(ok(95));
  closing = Promise.resolve();
  /** Gone from the card since the list was made. */
  gone = new Set<number>();

  open() {
    this.calls.push('open');
    return this.opening;
  }
  close() {
    this.calls.push('close');
    return this.closing;
  }
  page(start: number, count: number) {
    this.calls.push(`page ${start} ${count}`);
    const files = Array.from({ length: Math.min(count, 95 - start) }, (_, index) =>
      file(1000 - start - index),
    );
    return Promise.resolve(ok(files.filter(({ handle }) => !this.gone.has(handle))));
  }
  thumbnail(): Promise<Result<Uint8Array, CameraError>> {
    return Promise.resolve(ok(new Uint8Array(1)));
  }
  preview() {
    return Promise.resolve(ok(new Uint8Array(2)));
  }
  read() {
    return Promise.resolve(ok(new Uint8Array(3)));
  }
  download(_handle: number, _folder: string, name: string): Promise<Result<string, CameraError>> {
    return Promise.resolve(ok(name));
  }
}

describe('WirelessMedia', () => {
  let port: Port;
  let views: WirelessView[];
  let letGo: number;
  let media: WirelessMedia;
  const stages = () => views.map(({ stage, ended }) => (ended ? `${stage} ${ended}` : stage));

  beforeEach(() => {
    vi.useFakeTimers();
    port = new Port();
    views = [];
    letGo = 0;
    media = new WirelessMedia({
      port,
      letGo: () => {
        letGo++;
        return Promise.resolve();
      },
      changed: (view) => views.push(view),
      log: () => undefined,
      restAfter: 1000,
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('gives the newest first and more on request, up to the end', async () => {
    expect(await media.open()).toEqual(ok(true));
    const first = await media.list();
    expect(first.ok && first.value.map(({ handle }) => handle).slice(0, 2)).toEqual([1000, 999]);
    expect(first.ok && first.value.length).toBe(40);
    expect(media.hasOlder).toBe(true);
    media.more();
    media.more();
    expect(await media.list().then((files) => files.ok && files.value.length)).toBe(80);
    media.more();
    expect(await media.list().then((files) => files.ok && files.value.length)).toBe(95);
    expect(media.hasOlder).toBe(false);
    const asked = port.calls.length;
    await media.list();
    expect(port.calls.length).toBe(asked);
  });

  it('reads on past files that are gone', async () => {
    port.gone = new Set([1000, 995]);
    await media.open();
    const files = await media.list();
    expect(files.ok && files.value.length).toBe(38);
    expect(port.calls).toEqual(['open', 'page 0 10', 'page 10 10', 'page 20 10', 'page 30 10']);
  });

  it('tells each step, and the list only once it can be read', async () => {
    let arrive: (total: Result<number, CameraError>) => void = () => undefined;
    port.opening = new Promise((resolve) => (arrive = resolve));
    const opening = media.open();
    await Promise.resolve();
    for (const stage of ['bluetooth', 'network', 'camera', 'confirm', 'open'] as const) media.reached(stage);
    expect(stages()).toEqual(['bluetooth', 'network', 'camera', 'confirm']);
    expect((await media.list()).ok).toBe(false);
    arrive(ok(95));
    await opening;
    expect(stages().at(-1)).toBe('open');
  });

  it('lets nothing come in between while a file is copied, and stays open for as long as it takes', async () => {
    await media.open();
    let arrive: (name: Result<string, CameraError>) => void = () => undefined;
    const asked: string[] = [];
    port.download = () => {
      asked.push('download');
      return new Promise((resolve) => (arrive = resolve));
    };
    port.thumbnail = () => {
      asked.push('thumbnail');
      return Promise.resolve(ok(new Uint8Array(1)));
    };
    const copy = media.download(1, '/x', 'a.MOV');
    const picture = media.thumbnail(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(asked).toEqual(['download']);
    expect(media.view().stage).toBe('open');
    arrive(ok('a.MOV'));
    expect((await copy).ok && (await picture).ok).toBe(true);
    expect(asked).toEqual(['download', 'thumbnail']);
    await vi.advanceTimersByTimeAsync(1001);
    expect(media.view()).toEqual({ stage: 'closed', ended: 'rest' });
  });

  it('no longer asks what was still waiting when it was closed', async () => {
    await media.open();
    let arrive: (name: Result<string, CameraError>) => void = () => undefined;
    port.download = () => new Promise((resolve) => (arrive = resolve));
    const copy = media.download(1, '/x', 'a.MOV');
    const picture = media.thumbnail(2);
    await Promise.resolve();
    await media.close();
    await media.open();
    arrive(err(cameraError('DISCONNECTED', 'x')));
    expect((await copy).ok).toBe(false);
    const late = await picture;
    expect(late.ok ? '' : late.error.kind).toBe('NO_CAMERA');
  });

  it('says why it did not open, and lets Bluetooth go', async () => {
    port.opening = Promise.resolve(err(cameraError('NOT_PAIRED', 'x')));
    const opened = await media.open();
    media.reached('closed');
    expect(opened.ok ? '' : opened.error.kind).toBe('NOT_PAIRED');
    expect(stages()).toEqual(['bluetooth', 'closed']);
    expect(letGo).toBe(1);
  });

  it('can be given up on the way, and opens again only after the Mac is back', async () => {
    let arrive: (total: Result<number, CameraError>) => void = () => undefined;
    let leave: () => void = () => undefined;
    port.opening = new Promise((resolve) => (arrive = resolve));
    port.closing = new Promise((resolve) => (leave = resolve));
    const first = media.open();
    await Promise.resolve();
    const closing = media.close();
    arrive(err(cameraError('DISCONNECTED', 'x')));
    expect(await first).toEqual(ok(false));
    port.opening = Promise.resolve(ok(95));
    const second = media.open();
    await Promise.resolve();
    expect(port.calls).toEqual(['open', 'close']);
    leave();
    await closing;
    expect(await second).toEqual(ok(true));
    expect(stages()).toEqual(['bluetooth', 'closed', 'bluetooth', 'open']);
  });

  it('closes when nobody looks, but not while something is under way', async () => {
    await media.open();
    vi.advanceTimersByTime(900);
    await media.thumbnail(1000);
    vi.advanceTimersByTime(900);
    media.touch();
    vi.advanceTimersByTime(900);
    expect(media.view().stage).toBe('open');
    await vi.advanceTimersByTimeAsync(200);
    expect(media.view()).toEqual({ stage: 'closed', ended: 'rest' });
    expect(port.calls.at(-1)).toBe('close');
    expect(letGo).toBe(1);
  });

  it('keeps the photos while the connection comes back, and goes on with the same question', async () => {
    await media.open();
    const files = await media.list();
    let arrive: (bytes: Result<Uint8Array, CameraError>) => void = () => undefined;
    port.thumbnail = () => new Promise((resolve) => (arrive = resolve));
    const picture = media.thumbnail(1000);
    await vi.advanceTimersByTimeAsync(0);
    for (const stage of ['again', 'bluetooth', 'network', 'camera', 'confirm'] as const) media.reached(stage);
    expect(media.view()).toEqual({ stage: 'open', back: 'confirm' });
    await vi.advanceTimersByTimeAsync(5000);
    media.reached('open');
    expect(media.view()).toEqual({ stage: 'open' });
    arrive(ok(new Uint8Array(1)));
    expect((await picture).ok).toBe(true);
    expect(await media.list()).toEqual(files);
    expect(letGo).toBe(0);
  });

  it('says nothing when the connection ends while nobody asks', async () => {
    await media.open();
    const told = views.length;
    media.reached('resting');
    expect(views.length).toBe(told);
    expect((await media.thumbnail(1000)).ok).toBe(true);
  });

  it('gives up when the connection does not come back', async () => {
    await media.open();
    media.reached('again');
    media.reached('resting');
    expect(media.view()).toEqual({ stage: 'closed', ended: 'lost' });
    await vi.advanceTimersByTimeAsync(0);
    expect(port.calls.at(-1)).toBe('close');
    expect(letGo).toBe(1);
    expect(await media.open()).toEqual(ok(true));
    expect(media.view()).toEqual({ stage: 'open' });
  });

  it('notices a camera that is gone', async () => {
    await media.open();
    media.reached('closed');
    expect(media.view()).toEqual({ stage: 'closed', ended: 'lost' });
    const files = await media.list();
    expect(files.ok ? '' : files.error.kind).toBe('NO_CAMERA');
    expect(await media.open()).toEqual(ok(true));
    expect(media.view()).toEqual({ stage: 'open' });
  });
});
