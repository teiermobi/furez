import { STARTER_RECIPES } from '@frs/application';
import { describe, expect, it } from 'vitest';
import { TABLES } from '../shared/i18n';
import { startersIn } from './starters';

describe('the recipes a new library starts with', () => {
  it('are in German what the package brings along', () => {
    expect(startersIn(TABLES.de)).toEqual(STARTER_RECIPES);
  });

  it('are the same recipes in English, by other names', () => {
    const english = startersIn(TABLES.en);
    expect(english.map((recipe) => recipe.settings)).toEqual(
      STARTER_RECIPES.map((recipe) => recipe.settings),
    );
    expect(english.map((recipe) => recipe.name)).toEqual(['City by Day', 'Soft Portrait', 'Clear Black']);
  });
});
