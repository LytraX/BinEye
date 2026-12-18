/** A new sheet's id and name, as its tab gets them */
/** "Sheet 1", "Sheet 2", ...: the next number, counting the sheets, that no sheet's name has */
export function nextSheetName(sheets: readonly { displayName: string }[]): string {
  const names = new Set(sheets.map(t => t.displayName));
  let n = sheets.length + 1;
  while (names.has(`Sheet ${n}`)) n++;
  return `Sheet ${n}`;
}

/** "sheet-<n>": the first number no sheet's id has */
export function nextSheetId(sheets: readonly { id: string }[]): string {
  const ids = new Set(sheets.map(t => t.id));
  let n = 1;
  while (ids.has(`sheet-${n}`)) n++;
  return `sheet-${n}`;
}
