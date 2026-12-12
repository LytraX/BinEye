import { sourceReferences } from '../../../format/bitsmixer/source-references';
import type { BmUiNode } from './sheet';

export { REPORT_IMAGE_MAX, sourceReferences } from '../../../format/bitsmixer/source-references';

/** Source ids read by a node, whether they provide its value or its stored images. */
export function nodeSources(node: BmUiNode): string[] {
  return sourceReferences(node).map(ref => ref.source);
}

export function mapNodeSources(node: BmUiNode, map: (id: string) => string): BmUiNode {
  if (node.kind === 'monitor.report') {
    const images = node.images.map(image => {
      const source = map(image.source);
      return source === image.source ? image : { ...image, source };
    });
    return images.some((image, i) => image !== node.images[i]) ? { ...node, images } : node;
  }
  if (
    (node.kind === 'file' || node.kind === 'input' || node.kind === 'input.list') &&
    node.source
  ) {
    const source = map(node.source);
    if (source !== node.source) return { ...node, source };
  }
  return node;
}
