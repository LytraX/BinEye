/**
 * `--environment NAME` and `GROUP=NAME`, and an agent's `environments`: which environment each group
 * of a document's variables uses for one run. The document's own choice stays as it is
 */
import { DETECT_BYTES, detectFileKind } from '../../format/common/detect';
import {
  variablesOf,
  withGroup,
  type VariableGroup,
  type VariablesRead,
} from '../../format/bitsmixer/variables';
import { sameName } from '../../utils/names';
import { isPlainObject } from '../../utils/object';
import { bitsMixerDocument } from '../bitsmixer/document';
import { FileEmbedded } from '../bitsmixer/embedded';
import { DOC } from '../bitsmixer/specs';
import { openDocument, type OpenDocument } from '../document';
import { nearestName, quotedName } from '../names';
import { say, speaksToAgents } from '../texts';
import { UsageError } from './usage-error';

interface Choice {
  group: VariableGroup;
  environment: { id: string; name: string };
}

/** The one a name or an id means: its name alone, unless another has it too */
const isCalled = ({ id, name }: { id: string; name: string }, given: string) =>
  sameName(name, given) || id === given;

const everyChoice = ({ groups }: VariablesRead): Choice[] =>
  groups.flatMap(group => group.environments.map(environment => ({ group, environment })));

/** How it is written: with its group where another group has the name, by ids where that isn't enough */
function written({ group, environment }: Choice, all: readonly Choice[]): string {
  const same = all.filter(one => sameName(one.environment.name, environment.name));
  if (same.length === 1) return environment.name;
  const inGroup = same.filter(one => sameName(one.group.name, group.name));
  return inGroup.length === 1
    ? `${group.name}=${environment.name}`
    : `${group.id}=${environment.id}`;
}

function choiceOf(given: string, all: readonly Choice[]): Choice {
  const named = all.filter(({ environment }) => isCalled(environment, given));
  // A name can have a = of its own, so the whole is looked for first
  const found = named.length
    ? named
    : all.filter(({ group, environment }) =>
        [...given.matchAll(/=/g)].some(
          ({ index }) =>
            isCalled(group, given.slice(0, index)) && isCalled(environment, given.slice(index + 1))
        )
      );
  if (found.length === 1) return found[0];
  const lines = (found.length ? found : all).map(one => {
    const use = written(one, all);
    return speaksToAgents() ? JSON.stringify(use) : `  --environment ${quotedName(use)}`;
  });
  if (found.length) {
    const key = 'cli.environments.ambiguous';
    throw new UsageError(say(key, { given }), lines, key);
  }
  const key = 'cli.environments.unknown';
  const near = nearestName(
    given,
    all.map(one => written(one, all))
  );
  throw new UsageError(
    `${say(key, { given })}${near} ${say('cli.environments.known')}`,
    lines,
    key
  );
}

const none = () => {
  const key = 'cli.environments.none';
  return new UsageError(say(key), [], key);
};

/** The manifest with each of the environments wanted in use. Throws a `UsageError` */
export function inEnvironments(manifest: string, wanted: readonly string[]): string {
  let read: unknown;
  try {
    read = JSON.parse(manifest);
  } catch {
    // Said by whoever opens it
    return manifest;
  }
  if (!isPlainObject(read)) return manifest;
  const variables = variablesOf(read.variables);
  const all = everyChoice(variables);
  if (!all.length) throw none();
  let next = variables;
  const chosen = new Set<string>();
  for (const given of wanted) {
    const { group, environment } = choiceOf(given, all);
    if (chosen.has(group.id)) {
      const key = 'cli.environments.twice';
      throw new UsageError(say(key, { group: group.name }), [], key);
    }
    chosen.add(group.id);
    next = withGroup(next, group.id, one => ({ ...one, picked: environment.id })) ?? next;
  }
  return JSON.stringify({ ...read, variables: next.raw });
}

/** `openDocument`, with these environments in use where any are wanted */
export function openInEnvironments(
  path: string,
  wanted: readonly string[],
  engineId = DOC
): OpenDocument {
  const full = bineyeHost.absolutePath(path);
  const file = wanted.length ? bitsMixerFile(full) : null;
  if (file === null) {
    const opened = openDocument(path, engineId);
    if (!wanted.length) return opened;
    // A Words document has no variables
    opened.close();
    throw none();
  }
  let embedded: FileEmbedded;
  try {
    embedded = new FileEmbedded(file, full, engineId);
  } catch (error) {
    bineyeHost.releaseFile(file);
    throw error;
  }
  let manifest: string;
  try {
    manifest = inEnvironments(embedded.manifest, wanted);
  } catch (error) {
    embedded.close();
    throw error;
  }
  return bitsMixerDocument(manifest, embedded);
}

/** A BitsMixer document's file, open; null for anything else */
function bitsMixerFile(path: string): string | null {
  const opened = bineyeHost.openFile(path);
  if ('error' in opened) return null;
  const { file, size } = opened;
  const head = size ? new Uint8Array(bineyeHost.readFile(file, 0, DETECT_BYTES)) : null;
  if (head && detectFileKind(head) === 'bitsmixer') return file;
  bineyeHost.releaseFile(file);
  return null;
}
