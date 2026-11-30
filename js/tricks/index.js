// Built-in tricks. They load through the same path as user tricks.
export const BUILTIN = [
  './builtin/brushes.js',
  './builtin/shapes.js',
  './builtin/tools.js',
  './builtin/filters.js',
  './builtin/extras.js',
  './builtin/blends.js',
  './builtin/rhythm.js',
  './builtin/correct.js',
].map(p => new URL(p, import.meta.url).href);
