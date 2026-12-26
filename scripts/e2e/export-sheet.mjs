/**
 * In the page: the shown sheet's PNG by the app's own export, and the part of the sheet it has above
 * its watermark. `kind` is 'bitsmixer' or 'words'; needs the page helpers of cdp.mjs
 */
export async function exportSheet(kind, scale) {
  const { engine, mod } = window.__e2e;
  const tools = '/features/tools/';
  const { blob, scale: used } =
    kind === 'bitsmixer'
      ? await (
          await mod(`${tools}bitsmixer/features/sheets/bitsmixer-sheet/export-sheet.ts`)
        ).exportShownSheet(engine(), 'png', scale)
      : await (
          await mod(`${tools}words/features/calculator/export/export-sheet.ts`)
        ).exportCalculatorSheet(engine(), { format: 'png', scale });
  const { sceneBounds } = await mod('/features/node-canvas/export/scene.ts');
  const nodes = [...document.querySelectorAll('[data-node-canvas-node]')]
    .filter(node => node.getClientRects().length)
    .map(node => engine().getNodeRect(node.dataset.nodeCanvasNode));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) {
    text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  }
  return { png: btoa(text), scale: used, bounds: sceneBounds(nodes) };
}
