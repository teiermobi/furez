/** What `fetch` gives back, as far as it is needed here. */
export interface Opened {
  ok: boolean;
  body: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array | undefined }> } } | null;
}
export type OpenUrl = (
  url: string,
  init: { signal: AbortSignal; credentials: 'omit'; headers: Record<string, string> },
) => Promise<Opened>;

/** Nothing about the person or the device: not even its language. */
const HEADERS = { Accept: 'application/json', 'Accept-Language': '*', 'User-Agent': 'FUREZ' };

/**
 * Loads a text file. Gives up after so many milliseconds, and as soon as the file turns out to be longer than so many
 * bytes: it is read piece by piece, and then never to its end.
 */
export async function downloadText(
  open: OpenUrl,
  url: string,
  { bytes, milliseconds }: { bytes: number; milliseconds: number },
): Promise<string> {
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

async function read(open: OpenUrl, url: string, bytes: number, signal: AbortSignal): Promise<string> {
  const answer = await open(url, { signal, credentials: 'omit', headers: HEADERS });
  if (!answer.ok || !answer.body) throw new Error('no file');
  const reader = answer.body.getReader();
  const decoder = new TextDecoder();
  let [text, length] = ['', 0];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    if (!value) continue;
    length += value.length;
    if (length > bytes) throw new Error('too long');
    text += decoder.decode(value, { stream: true });
  }
}
