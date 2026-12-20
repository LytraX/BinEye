/** Files this server wrote in this session, of one kind: they are its own to write over */
import { fileKey } from '../headless/commands/run-writes';

export interface MadeFiles {
  note: (path: string) => void;
  has: (path: string) => boolean;
}

export function madeFiles(): MadeFiles {
  const made = new Set<string>();
  return {
    note: path => void made.add(fileKey(path)),
    has: path => made.has(fileKey(path)),
  };
}
