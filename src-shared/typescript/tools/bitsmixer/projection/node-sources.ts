import { sourceReferences } from '../../../format/bitsmixer/source-references';
import type { OpaqueNodeDoc } from '../../../format/bitsmixer/schema';
import type { BmUiNode } from './sheet';

export { REPORT_IMAGE_MAX, sourceReferences } from '../../../format/bitsmixer/source-references';

/**
 * Source ids an opaque node names, in the fields every kind names them in (`source`, and a list of
 * images' own): its sources stay in the document with it, though nothing here reads them
 */
function opaqueSources(raw: OpaqueNodeDoc): string[] {
  const images = sourceReferences({ ...raw, kind: 'monitor.report' });
  const own = sourceReferences({ ...raw, kind: 'input' });
  return [...own, ...images].map(ref => ref.source);
}

/** Source ids read by a node, whether they provide its value or its stored images. */
export function nodeSources(node: BmUiNode): string[] {
  if (node.kind === 'opaque') return opaqueSources(node.raw);
  return sourceReferences(node).map(ref => ref.source);
}

/** A Request without what came back for it: that is the one's that sent it, and no copy's */
export function withoutReply(node: BmUiNode): BmUiNode {
  if (node.kind !== 'request.http' || node.source === undefined) return node;
  const { source: _source, ...own } = node;
  void _source;
  return own;
}

export function mapNodeSources(node: BmUiNode, map: (id: string) => string): BmUiNode {
  if (node.kind === 'opaque') {
    if (opaqueSources(node.raw).every(id => map(id) === id)) return node;
    const { source, images } = node.raw;
    return {
      ...node,
      raw: {
        ...node.raw,
        ...(typeof source === 'string' ? { source: map(source) } : {}),
        ...(Array.isArray(images)
          ? {
              images: images.map((image: unknown) =>
                image && typeof image === 'object' && 'source' in image
                  ? { ...image, source: map(String(image.source)) }
                  : image
              ),
            }
          : {}),
      },
    };
  }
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
