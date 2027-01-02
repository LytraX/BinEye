/**
 * What a document's manifest says that isn't among its inputs, outputs and nodes: its id, by which
 * the app knows what it allowed the document, and the secrets that the environments of its variables
 * name
 */
import { SECRET_NAME } from '../../format/bitsmixer/schema';
import { variablesOf } from '../../format/bitsmixer/variables';
import { environmentOf } from '../../tools/bitsmixer/projection/variables';
import { isPlainObject } from '../../utils/object';
import { FileEmbedded } from '../bitsmixer/embedded';

/** A secret that a variable's value in an environment stands for */
export interface EnvironmentSecret {
  secret: string;
  group: string;
  environment: string;
  variable: string;
  /** Whether the document uses this environment */
  isInUse: boolean;
}

export interface ManifestFacts {
  /** "" for a document that has none */
  id: string;
  named: EnvironmentSecret[];
}

const NO_FACTS: ManifestFacts = { id: '', named: [] };

/** Of the document at `path`, which was opened before: of one that can't be read there are none */
export function manifestFacts(path: string): ManifestFacts {
  const full = bineyeHost.absolutePath(path);
  const opened = bineyeHost.openFile(full);
  if ('error' in opened) return NO_FACTS;
  let embedded: FileEmbedded;
  try {
    embedded = new FileEmbedded(opened.file, full, 'facts');
  } catch (error) {
    bineyeHost.releaseFile(opened.file);
    throw error;
  }
  try {
    const manifest: unknown = JSON.parse(embedded.manifest);
    if (!isPlainObject(manifest)) return NO_FACTS;
    const { id, variables } = manifest;
    return { id: typeof id === 'string' ? id : '', named: namedIn(variables) };
  } finally {
    embedded.close();
  }
}

function namedIn(variables: unknown): EnvironmentSecret[] {
  return variablesOf(variables).groups.flatMap(group => {
    const used = environmentOf(group);
    return group.environments.flatMap(environment =>
      group.variables.flatMap(variable => {
        const value = environment.values[variable.id];
        const secret = isPlainObject(value) ? value.secret : undefined;
        if (typeof secret !== 'string' || !SECRET_NAME.test(secret)) return [];
        return [
          {
            ...{ secret, group: group.name, environment: environment.name },
            ...{ variable: variable.name, isInUse: environment === used },
          },
        ];
      })
    );
  });
}
