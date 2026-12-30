/** What `fetch` gives back, as far as it is needed here. */
export interface Opened {
  ok: boolean;
  status?: number;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array | undefined }> } } | null;
}
export type OpenUrl = (
  url: string,
  init: { signal: AbortSignal; credentials: 'omit'; headers: Record<string, string> },
) => Promise<Opened>;

/** Nothing about the person or the device: not even its language. */
const HEADERS = { Accept: 'application/json', 'Accept-Language': '*', 'User-Agent': 'FUREZ' };

export interface DownloadLimits {
  bytes: number;
  milliseconds: number;
}

/** There is somebody at the address, but not the file. */
export class NoFile extends Error {}
/** The file is longer than allowed. */
export class TooLong extends Error {}

export async function downloadText(open: OpenUrl, url: string, limits: DownloadLimits): Promise<string> {
  return new TextDecoder().decode(await downloadBytes(open, url, limits));
}

/**
 * Loads a file. Gives up after so many milliseconds, and as soon as the file turns out to be longer than so many
 * bytes: it is read piece by piece, and then never to its end.
 */
export async function downloadBytes(
  open: OpenUrl,
  url: string,
  { bytes, milliseconds }: DownloadLimits,
): Promise<Uint8Array> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'));
    }, milliseconds);
  });
  try {
    return await Promise.race([read(open, url, bytes, stop.signal), late]);
  } finally {
    clearTimeout(timer);
    // Ends whatever is still under way; after a complete answer there is nothing left to end.
    stop.abort();
  }
}

async function read(open: OpenUrl, url: string, bytes: number, signal: AbortSignal): Promise<Uint8Array> {
  const answer = await open(url, { signal, credentials: 'omit', headers: HEADERS });
  if (!answer.ok || !answer.body) throw new NoFile(`HTTP ${answer.status ?? 'without a file'}`);
  const reader = answer.body.getReader();
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    length += value.length;
    if (length > bytes) throw new TooLong(`more than ${bytes} bytes`);
    pieces.push(value);
  }
  const file = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    file.set(piece, at);
    at += piece.length;
  }
  return file;
}
