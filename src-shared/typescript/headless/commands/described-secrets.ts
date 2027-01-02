/**
 * The secrets of a document as `describe` tells them: where each is used, by which environments, and
 * where a value of it is kept. By their names alone: nothing is opened, and no system is asked
 */
import type { SecretForm } from '../../tools/bitsmixer/projection/secret';
import type { DocumentSecret, OpenDocument } from '../document';
import type { NamedNode } from '../output';
import { DeviceSecrets, type Lack } from './device-secrets';

/** A variable that a secret is in one environment */
interface EnvironmentUse {
  group: string;
  environment: string;
  variable: string;
  /** Whether the document uses this environment */
  isInUse: boolean;
}

export interface DescribedSecret extends Partial<NamedNode> {
  name: string;
  form: SecretForm;
  keptInDocument?: true;
  /** The environments whose variables take it */
  environments?: EnvironmentUse[];
  /** Whether BinEye may give this document the one it keeps on this computer */
  onThisComputer?: 'allowed' | 'notAllowed';
}

export interface DescribedSecrets {
  secrets: DescribedSecret[];
  /** What there is to say of the secrets on this computer */
  notes: Lack[];
}

/** Each Secret node, and once each name that only the variables have */
function listed(secrets: readonly DocumentSecret[]): DescribedSecret[] {
  // One of a group that this build can't use has no place
  const nodes = secrets.filter(({ environment, sheetId }) => !environment && sheetId !== '');
  const known = new Set(nodes.map(({ name }) => name));
  const others = new Map(
    secrets.flatMap(({ name, form, keptInDocument }) =>
      known.has(name) ? [] : [[name, { name, form, ...(keptInDocument && { keptInDocument }) }]]
    )
  );
  return [...nodes, ...others.values()];
}

function usesOf(opened: OpenDocument): Map<string, EnvironmentUse[]> {
  const picked = new Map(opened.graph().variables?.groups.map(({ id, picked }) => [id, picked]));
  const uses = new Map<string, EnvironmentUse[]>();
  for (const { name, environment } of opened.secrets) {
    if (!environment) continue;
    const { group, groupName, id, variableName } = environment;
    const use = {
      ...{ group: groupName, environment: environment.name, variable: variableName },
      isInUse: picked.get(group) === id,
    };
    uses.set(name, [...(uses.get(name) ?? []), use]);
  }
  return uses;
}

export function describedSecrets(path: string, opened: OpenDocument): DescribedSecrets {
  if (!opened.secrets.length) return { secrets: [], notes: [] };
  const device = new DeviceSecrets(path, opened);
  const uses = usesOf(opened);
  const secrets = listed(opened.secrets).map(secret => {
    const environments = uses.get(secret.name);
    const onThisComputer = device.has(secret.name);
    return {
      ...secret,
      ...(environments ? { environments } : {}),
      ...(onThisComputer ? { onThisComputer } : {}),
    };
  });
  return { secrets, notes: device.notesOn(secrets.map(({ name }) => name)) };
}
