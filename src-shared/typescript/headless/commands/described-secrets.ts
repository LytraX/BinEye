/**
 * The secrets of a document as `describe` tells them: where each is used, by which environments, and
 * where a value of it is kept. By their names alone: nothing is opened, and no system is asked
 */
import type { SecretForm } from '../../tools/bitsmixer/projection/secret';
import type { OpenDocument } from '../document';
import type { NamedNode } from '../output';
import { DeviceSecrets, type Lack } from './device-secrets';
import { manifestFacts, type EnvironmentSecret } from './manifest-facts';

export interface DescribedSecret extends Partial<NamedNode> {
  name: string;
  form: SecretForm;
  keptInDocument?: true;
  /** The environments whose variables take it */
  environments?: Omit<EnvironmentSecret, 'secret'>[];
  /** Whether BinEye may give this document the one it keeps on this computer */
  onThisComputer?: 'allowed' | 'notAllowed';
}

export interface DescribedSecrets {
  secrets: DescribedSecret[];
  /** What there is to say of the secrets on this computer */
  notes: Lack[];
}

export function describedSecrets(path: string, opened: OpenDocument): DescribedSecrets {
  if (!opened.secrets.length && !opened.graph().variables) return { secrets: [], notes: [] };
  const facts = manifestFacts(path);
  const known = new Set(opened.secrets.map(({ name }) => name));
  const others = [...new Set(facts.named.map(({ secret }) => secret))].filter(
    name => !known.has(name)
  );
  const kept = opened.keptSecrets?.names ?? [];
  const all: DescribedSecret[] = [
    ...opened.secrets,
    ...others.map(name => ({
      ...{ name, form: 'text' as const },
      ...(kept.includes(name) ? { keptInDocument: true as const } : {}),
    })),
  ];
  if (!all.length) return { secrets: [], notes: [] };
  const device = new DeviceSecrets(path, facts);
  const secrets = all.map(secret => {
    const environments = facts.named.flatMap(({ secret: name, ...one }) =>
      name === secret.name ? [one] : []
    );
    const onThisComputer = device.has(secret.name);
    return {
      ...secret,
      ...(environments.length ? { environments } : {}),
      ...(onThisComputer ? { onThisComputer } : {}),
    };
  });
  return { secrets, notes: device.notesOn(all.map(({ name }) => name)) };
}
