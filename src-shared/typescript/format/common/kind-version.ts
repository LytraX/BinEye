/** For the kinds that write no `kindVersion`: absent is 1, and any other value is a newer BinEye's */
export function firstVersion(node: object): boolean {
  const { kindVersion } = node as { kindVersion?: unknown };
  return kindVersion === undefined || kindVersion === 1;
}
