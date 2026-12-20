/** What a window's page says of the documents open in it, bounded: every text of it is data */
import { isObject } from '../protocol';
import type { OpenDocument } from './messages';

/** The most characters of a name a window gives, of an id, and of a path */
export const NAME_MOST = 200;
export const ID_MOST = 64;
export const PATH_MOST = 32 * 1024;
/** The most selected nodes a document is told with */
const SELECTED_MOST = 50;

export const bounded = (value: unknown, most: number): string =>
  typeof value === 'string'
    ? Array.from(value.slice(0, 2 * most))
        .slice(0, most)
        .join('')
    : '';

export const named = (given: unknown): { id: string; name: string }[] =>
  (Array.isArray(given) ? given : []).filter(isObject).map(one => ({
    id: bounded(one.id, ID_MOST),
    name: bounded(one.name, NAME_MOST),
  }));

/** The documents a window's page gave, as far as they are what the messages say */
export function documentsOf(result: unknown): OpenDocument[] {
  const given = isObject(result) && Array.isArray(result.documents) ? result.documents : [];
  return given.filter(isObject).map(one => {
    const selected = named(one.selected).slice(0, SELECTED_MOST);
    return {
      id: bounded(one.id, ID_MOST),
      name: bounded(one.name, NAME_MOST),
      tool: one.tool === 'words' ? 'words' : 'bitsmixer',
      onScreen: one.onScreen === true,
      sheets: named(one.sheets),
      ...(typeof one.shown === 'string' ? { shown: bounded(one.shown, ID_MOST) } : {}),
      ...(selected.length ? { selected } : {}),
      unsaved: one.unsaved === true,
      ...(typeof one.path === 'string' ? { path: bounded(one.path, PATH_MOST) } : {}),
    };
  });
}
