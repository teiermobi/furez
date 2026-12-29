import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FILM_NAMES, type Recipe } from '@frs/domain';
import type { ImportPreview } from '@frs/application';
import { FilmFrame } from '../components/FilmFrame';
import { Icon } from '../components/icons';
import { Button, Sheet } from '../components/ui';
import { attempt } from '../lib/api';
import { KEYS } from '../lib/queries';
import { useUi } from '../lib/store';

const FORMAT_NAMES: Record<ImportPreview['format'], string> = {
  fujirecipe: 'Rezeptdatei',
  ofr: 'Open Fuji Recipe',
  text: 'Text',
  exif: 'Foto-Metadaten',
};

const NONE: ReadonlySet<string> = new Set();

/** Shows what an import would add; nothing is saved before "Übernehmen". */
export function ImportSheet({
  previews,
  onClose,
}: {
  previews: ImportPreview[] | undefined;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const toast = useUi((state) => state.toast);
  const select = useUi((state) => state.select);
  const recipes = useMemo(() => previews?.flatMap((preview) => preview.recipes) ?? [], [previews]);
  // Unticked recipes, remembered per import; a new import starts with everything ticked.
  const [unticked, setUnticked] = useState<{ of: ImportPreview[] | undefined; ids: ReadonlySet<string> }>({
    of: undefined,
    ids: new Set(),
  });
  const skipped = unticked.of === previews ? unticked.ids : NONE;
  const chosen = useMemo(
    () => new Set(recipes.filter((recipe) => !skipped.has(recipe.id)).map((recipe) => recipe.id)),
    [recipes, skipped],
  );
  const [busy, setBusy] = useState(false);

  const accept = async (): Promise<void> => {
    const selected = recipes.filter((recipe) => chosen.has(recipe.id));
    if (selected.length === 0) return;
    setBusy(true);
    const reply = await attempt('library.accept', { recipes: selected });
    setBusy(false);
    if (!reply.ok) {
      toast(reply.error.message, 'bad');
      return;
    }
    await client.invalidateQueries({ queryKey: KEYS.recipes });
    const [first] = reply.value;
    if (first) select(first.id);
    toast(
      reply.value.length === 1 ? '1 Rezept übernommen' : `${reply.value.length} Rezepte übernommen`,
      'good',
    );
    onClose();
  };

  const toggle = (recipe: Recipe): void => {
    const next = new Set(skipped);
    if (next.has(recipe.id)) next.delete(recipe.id);
    else next.add(recipe.id);
    setUnticked({ of: previews, ids: next });
  };

  return (
    <Sheet
      open={previews !== undefined}
      onClose={onClose}
      title="Rezepte importieren"
      width={680}
      footer={
        recipes.length === 0 ? (
          <Button onClick={onClose}>Schließen</Button>
        ) : (
          <>
            <Button tone="quiet" onClick={onClose}>
              Abbrechen
            </Button>
            <Button tone="primary" disabled={chosen.size === 0 || busy} onClick={() => void accept()}>
              {chosen.size === 1 ? '1 Rezept übernehmen' : `${chosen.size} Rezepte übernehmen`}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-8">
        {previews?.map((preview, index) => (
          <div key={index} className="flex flex-col gap-3">
            <span className="text-sm text-faint">{FORMAT_NAMES[preview.format]}</span>
            {preview.error && <p className="text-base text-warn">{preview.error}</p>}
            {preview.recipes.map((recipe) => (
              <label key={recipe.id} className="group relative flex cursor-pointer items-center gap-5 py-1">
                <input
                  type="checkbox"
                  checked={chosen.has(recipe.id)}
                  onChange={() => {
                    toggle(recipe);
                  }}
                  className="peer absolute inset-0 cursor-pointer opacity-0"
                />
                <Icon
                  name="check"
                  size={20}
                  className="-mr-1 shrink-0 text-accent opacity-0 transition-opacity peer-checked:opacity-100"
                />
                <FilmFrame
                  settings={recipe.settings}
                  grain={false}
                  className="block aspect-[3/2] w-[96px] shrink-0 opacity-45 transition-opacity peer-checked:opacity-100"
                />
                <span className="flex min-w-0 flex-col opacity-60 transition-opacity peer-checked:opacity-100">
                  <span className="truncate text-md font-medium text-chalk">{recipe.name}</span>
                  <span className="text-base text-dim">{FILM_NAMES[recipe.settings.filmSimulation]}</span>
                </span>
              </label>
            ))}
            {preview.issues.length > 0 && (
              <ul className="flex flex-col gap-1.5 pt-1">
                {preview.issues.map((issue, issueIndex) => (
                  <li key={issueIndex} className="text-base text-dim">
                    {issue.message}
                    {issue.found !== undefined && <span className="text-faint"> („{issue.found}“)</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {recipes.length === 0 && !previews?.some((preview) => preview.error) && (
          <p className="text-base text-dim">In der Auswahl steckt kein Rezept.</p>
        )}
      </div>
    </Sheet>
  );
}
