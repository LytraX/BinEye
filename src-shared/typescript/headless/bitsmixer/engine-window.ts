/**
 * The windows of the engine's values that a run reads, and the secrets that are shown in them
 * (ENGINE.md, "The cover"). The engine refuses a value made with any other: what reads one needs no
 * rule of its own
 */
import { errorKind } from '../../tools/bitsmixer/ops';

/** A value made with secrets that aren't shown here: the ids of their nodes */
export class CoveredValue extends Error {
  constructor(readonly secrets: readonly string[]) {
    super('covered');
  }
}

/** Whether an error's key says that a value is there, and covered */
export const isCoveredKey = (key: string | undefined): boolean =>
  key !== undefined && errorKind(key) === 'covered';

const NONE: readonly string[] = [];
let shownNow = NONE;

/** The secrets shown now; none outside of `showing` */
export const shownSecrets = (): readonly string[] => shownNow;

/** Does `work` with the secrets of these nodes shown in everything it reads */
export async function showing(
  secrets: readonly string[],
  work: () => Promise<void>
): Promise<void> {
  shownNow = secrets;
  try {
    await work();
  } finally {
    shownNow = NONE;
  }
}

export interface Cover {
  /** In place of those `showing` gives */
  shown?: readonly string[];
  /** A covered value is worked out, and refused then: with its own error, or as covered */
  runCovered?: boolean;
}

export const engineWindow = (
  node: string,
  port: string,
  offset: number,
  length: number,
  { shown = shownNow, runCovered = false }: Cover = {}
): ReturnType<typeof bineyeHost.window> =>
  bineyeHost.window(node, port, offset, length, shown, runCovered);
