/** A reply's body as an Input of its own, which the document saves; a reply itself it doesn't */
import { BESIDE_GAP } from '@shared/domain/placement';
import { readsAsText } from '@shared/tools/bitsmixer/edit/input-value';
import type { ReplyValues } from '@shared/tools/bitsmixer/projection/request-graph';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import { hexToBytes } from '@shared/utils/hex';
import { addInput } from '@/bitsmixer/features/sheets/bitsmixer-sheet/paste-content';
import { sheetNodeSize } from '@/bitsmixer/stores/node-size';
import { replyOf } from '@/bitsmixer/stores/replies';
import { freePlaceAt } from './free-place';

/** In hex; empty for a reply without a body */
export const replyHex = (reply: ReplyValues | undefined): string =>
  reply && 'hex' in reply.body ? (reply.body.hex ?? '') : '';

export async function keepCopy(node: RequestNode): Promise<void> {
  const bytes = hexToBytes(replyHex(replyOf(node.id)));
  const under = { x: node.x, y: node.y + sheetNodeSize(node).height + BESIDE_GAP };
  await addInput(bytes, readsAsText(bytes) ? 'text' : 'hex', size => freePlaceAt(size, under));
}
