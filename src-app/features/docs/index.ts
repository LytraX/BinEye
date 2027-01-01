/** The documentation's view, loaded with the first page of it that opens */
import { i18n } from '@i18n';
import docs from '@shared/i18n/languages/en/docs';

// The view's texts come with it: nothing else needs them
i18n.addResourceBundle('en', 'translation', { docs }, true, false);

export { DocsView as default } from './docs-view';
export { readPage } from './pages';
