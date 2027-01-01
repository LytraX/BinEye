/** A reply's body as an Input of its own, which the document saves; a reply itself it doesn't */
import { BESIDE_GAP } from '@shared/domain/placement';
import { readsAsText } from '@shared/tools/bitsmixer/edit/input-value';
import { FILE_OUT, type RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { addInput } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-content';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { factsOf, type KeptReply } from '@/bitsmixer/stores/replies';
import { freePlaceAt } from './free-place';
import { readOutput } from './read-output';

/** Not one that a secret came back in, as it would be in the file */
export const canKeepCopy = (kept: KeptReply | undefined): boolean =>
  !!kept?.reply.size && kept.reply.covered === undefined;

export async function keepCopy(node: RequestNode): Promise<void> {
  if (!canKeepCopy(factsOf(node.id).kept)) return;
  const bytes = await readOutput(node.id, FILE_OUT);
  const under = { x: node.x, y: node.y + sheetNodeSize(node).height + BESIDE_GAP };
  await addInput(bytes, readsAsText(bytes) ? 'text' : 'hex', size => freePlaceAt(size, under));
}
