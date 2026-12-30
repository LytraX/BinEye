/** The sheets' code, bound to the ops this program has */
import { manifestReader } from '../../tools/bitsmixer/projection/read-manifest';
import { graphProjection } from '../../tools/bitsmixer/projection/graph';
import { portRules } from '../../tools/bitsmixer/projection/ports';
import { specOf } from '../../tools/bitsmixer/ops';

export const { fromManifest, chainGraphs } = manifestReader(specOf);
export const { projectGraph, engineEndOf, wireSource, wireType } = graphProjection(specOf);
export const { leftOutAt, missingInput, outputTypeOf, portsOf, wireEmpty } = portRules(specOf);

/** The document's container in the engine */
export const DOC = 'document';
