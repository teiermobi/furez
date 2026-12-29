import type { ImportPreview, LibraryService } from '@frs/application';
import type { Strings } from '../i18n/strings';

export interface Incoming {
  preview: ImportPreview;
  /** Lines or values that were left out, as they were found. */
  unread: string[];
  error: string | undefined;
}

/** Nothing a person would paste comes near this; a file of this size is not a recipe. */
const LONGEST = 2_000_000;

export async function readIncoming(
  library: LibraryService,
  source: 'text' | 'file',
  name: string,
  content: string,
  t: Strings,
): Promise<Incoming> {
  const nothing = source === 'text' ? t.add.nothingInText : t.add.nothingInFile;
  if (content.length > LONGEST)
    return { preview: { format: 'text', recipes: [], issues: [] }, unread: [], error: nothing };
  const preview = await library.previewImport(name, content);
  return {
    preview,
    unread: preview.issues.map((issue) => issue.found ?? issue.where),
    error: preview.recipes.length === 0 ? nothing : undefined,
  };
}

/** What iOS hands over when a file is opened with the app: "file:///…/Documents/Inbox/City%20by%20Day.fujirecipe". */
export function fileNameOf(uri: string): string {
  const last = uri.split(/[?#]/)[0]?.split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}
