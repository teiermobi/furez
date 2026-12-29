export interface Thanked {
  name: string;
  /** Who made it, or its licence. */
  note: string;
  url?: string;
}

/** Projects whose documentation showed how the camera works. No code comes from them; see THIRD-PARTY.md. */
export const FINDINGS: readonly Thanked[] = [
  { name: 'fujikit', note: 'maam00', url: 'https://github.com/maam00/fujikit' },
  { name: 'libfuji', note: 'petabyt', url: 'https://github.com/petabyt/libfuji' },
  { name: 'fuji-recipes', note: 'vekaev', url: 'https://github.com/vekaev/fuji-recipes' },
  { name: 'fujifilm-ptp-reference', note: 'zgrimz', url: 'https://github.com/zgrimz/fujifilm-ptp-reference' },
  {
    name: 'fujifilm-ptp-recipes',
    note: 'ILFforever',
    url: 'https://github.com/ILFforever/fujifilm-ptp-recipes',
  },
  { name: 'grawji', note: 'GPL-3.0' },
];

export const PHOTOGRAPHERS = [
  'Jérémie Crémer',
  'Christopher Campbell',
  'Fons Heijnsbroek',
  'Arthur Poulin',
  'Kevin Lee',
  'Bench Accounting',
] as const;
