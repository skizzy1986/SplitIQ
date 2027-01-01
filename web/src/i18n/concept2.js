import { i18n } from '@lingui/core';
import { messages as concept2En } from '../locales/concept2/en.po';
import { registerCatalogs } from './locale.js';

// Concept2 Logbook push's own words (#1002) live in a lazy catalog
// (src/locales/concept2), registered when the panel, the push control or the
// callback messages first load, keeping them out of first paint. Registering
// re-renders LanguageProvider, which holds a Spanish visitor until the Spanish
// catalog arrives, so neither component paints its words in the wrong language.
// The Coached and Story Sessions pattern (#983, #987).
i18n.load('en', concept2En);
registerCatalogs('dashboard', {
  name: 'concept2',
  source: concept2En,
  loaders: { es: () => import('../locales/concept2/es.po') },
});
