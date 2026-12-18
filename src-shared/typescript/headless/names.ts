/**
 * The names a command uses for a document's inputs and outputs. Every way to read what was typed is
 * tried against the names the document has: one match is it, and nothing is guessed
 */
import { sameName } from '../utils/names';
import type { Place } from './document';
import { nearest } from './nearest';
import { say } from './texts';

/** A way to write a place in a command: its name, with its sheet's before it or not, or its id */
export interface PlaceName {
  by: 'name' | 'id';
  use: string;
}

/** The names a place answers to, the shortest first */
function namesOfPlace({ name, sheet, isSheet }: Place): string[] {
  if (name === undefined) return [];
  return isSheet ? [name] : [name, `${sheet}/${name}`];
}

const isCalled = (place: Place, text: string) =>
  namesOfPlace(place).some(name => sameName(name, text));

/** An id, also without its port where the node has one output only */
const hasId = ({ ref, sheetId, id }: Place, text: string) =>
  ref === text || `${sheetId}/${id}` === text;

/** What `run` takes for a place and for no other one */
export function nameOf(place: Place, all: readonly Place[]): PlaceName {
  const use = namesOfPlace(place).find(name => all.filter(p => isCalled(p, name)).length === 1);
  return use === undefined ? { by: 'id', use: place.ref } : { by: 'name', use };
}

/** The places a text names, by the kind of name the option takes */
export function placesCalled<T extends Place>(
  text: string,
  places: readonly T[],
  by: PlaceName['by']
): T[] {
  const found = places.filter(place => (by === 'id' ? hasId(place, text) : isCalled(place, text)));
  // A view's id is its node's, whose outputs may have ids of their own
  return by === 'id' && found.length > 1 ? exactly(found, text) : found;
}

function exactly<T extends Place>(places: readonly T[], text: string): T[] {
  const exact = places.filter(({ ref }) => ref === text);
  return exact.length ? exact : [...places];
}

/** Every way to read `NAME=VALUE`: a name may have `=` in it, and so may a value */
export function assignmentsIn<T extends Place>(
  text: string,
  places: readonly T[],
  by: PlaceName['by']
): { place: T; value: string }[] {
  const found: { place: T; value: string }[] = [];
  for (let at = text.indexOf('='); at >= 0; at = text.indexOf('=', at + 1)) {
    const value = text.slice(at + 1);
    for (const place of placesCalled(text.slice(0, at), places, by)) found.push({ place, value });
  }
  return found;
}

/** The most names an error lists */
const LISTED = 20;

/**
 * How messages name a place: as the command line's options take it, or as the MCP server's tools
 * take it in their arguments. One program is one or the other, so the server switches it at start
 */
let naming: 'options' | 'arguments' = 'options';

export function nameAsArguments(): void {
  naming = 'arguments';
}

/** A place as an option, or a tool's argument, takes it */
export function placeWords(
  option: 'in' | 'out' | 'sheet',
  by: PlaceName['by'],
  use: string
): string {
  if (naming === 'options') return `--${option}${by === 'id' ? '-id' : ''} ${quotedName(use)}`;
  // An input is an entry of `inputs`; an output and a sheet are taken by their name or their id
  return option === 'in' ? JSON.stringify({ [by]: use }) : JSON.stringify(use);
}

/** Places as an option takes them, a line each and the named ones first */
export function listed(
  places: readonly Place[],
  all: readonly Place[],
  option: 'in' | 'out'
): string[] {
  const names = places.map(place => ({ place, ...nameOf(place, all) }));
  const named = names.filter(({ by }) => by === 'name');
  const others = names.filter(({ by }) => by === 'id');
  const shown = [...named, ...others].slice(0, LISTED).map(({ place, by, use }) => {
    const id = by === 'id' ? `  (${place.title}, ${place.sheet})` : '';
    return `  ${placeWords(option, by, use)}${id}`;
  });
  const more = places.length - shown.length;
  return more > 0 ? [...shown, `  ${say('cli.names.more', { count: more })}`] : shown;
}

/** A name as a shell takes it whole */
export function quotedName(name: string): string {
  return /[\s"'&|<>()$`;*?!#%^]/.test(name) ? `"${name}"` : name;
}

/** The name that was meant, as a sentence of its own; empty when none is near */
export function didYouMean(text: string, all: readonly Place[]): string {
  const names = all.flatMap(place => {
    const { by, use } = nameOf(place, all);
    return by === 'name' ? [use] : [];
  });
  const near = nearest(text, names);
  return near === undefined ? '' : ` ${say('cli.usage.didYouMean', { nearest: `“${near}”` })}`;
}
