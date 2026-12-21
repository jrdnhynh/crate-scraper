import type { CategoryKey } from './components/Icons'

/** Sample categories, in display order. `folder` is the folder in the exported zip. */
export const CATEGORIES: { key: CategoryKey; label: string; folder: string; term?: string; stage: number }[] = [
  { key: 'stems', label: 'Stems', folder: 'Stems', term: 'stem', stage: 1 },
  { key: 'kicks', label: 'Kicks', folder: 'Kicks', term: 'kick', stage: 2 },
  { key: 'snares', label: 'Snares', folder: 'Snares', term: 'snare', stage: 2 },
  { key: 'claps', label: 'Claps', folder: 'Claps', term: 'clap', stage: 2 },
  { key: 'hats', label: 'Closed Hats', folder: 'Hats', term: 'hat', stage: 2 },
  { key: 'openhats', label: 'Open Hats', folder: 'Open Hats', term: 'openhat', stage: 2 },
  { key: 'cymbals', label: 'Cymbals', folder: 'Cymbals', term: 'cymbal', stage: 2 },
  { key: 'percussion', label: 'Percussion', folder: 'Percussion', term: 'perc', stage: 2 },
  { key: '808s', label: '808s', folder: '808s', term: '808', stage: 2 },
  { key: 'vocals', label: 'Vox Chops', folder: 'Vocals', term: 'chop', stage: 4 },
  { key: 'loops', label: 'Loops', folder: 'Loops', term: 'loop', stage: 3 },
  { key: 'picks', label: 'My Picks', folder: 'Picks', term: 'pick', stage: 6 },
  { key: 'melodies', label: 'Melodies', folder: 'Melodies', term: 'melody', stage: 7 },
  { key: 'fx', label: 'FX', folder: 'FX', term: 'fx', stage: 7 },
]
