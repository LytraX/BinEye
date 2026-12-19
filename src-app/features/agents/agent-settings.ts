/**
 * What Settings, Agents says of the open app: whether agents may use it, and those the user always
 * allows, by the name each client gives. `BinEye --mcp` and every window read both in the storage
 * file (src-shared/cpp/running/settings.cpp), and only the app writes them
 */
import { parseList, storedValue } from '@utils/store/stored-value';

const agentsOn = storedValue(
  'bineye.agents.on',
  text => text === 'true',
  on => String(on)
);

const allowed = storedValue<string[]>(
  'bineye.agents.allowed',
  text => parseList(text, name => (typeof name === 'string' && name ? name : null)),
  names => JSON.stringify(names)
);

/** The program of the setup copied last, to tell that BinEye was moved since */
const copiedProgram = storedValue<string>(
  'bineye.agents.setup',
  text => text ?? '',
  program => program
);

export const useAgentsOn = agentsOn.use;
export const setAgentsOn = agentsOn.set;

export const useAllowedAgents = allowed.use;
export const isAgentAllowed = (name: string): boolean => allowed.get().includes(name);

export function allowAgent(name: string): void {
  if (!isAgentAllowed(name)) allowed.set([...allowed.get(), name]);
}

export function removeAllowedAgent(name: string): void {
  allowed.set(allowed.get().filter(one => one !== name));
}

export const useCopiedProgram = copiedProgram.use;
export const keepCopiedProgram = copiedProgram.set;
