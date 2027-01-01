export type SourceNodeKind = 'file' | 'input' | 'input.list' | 'monitor.report' | 'request.http';
export const REPORT_IMAGE_MAX = 10 * 1024 ** 2;

/** Source fields shared by canvas nodes and the manifest's corresponding kinds. */
export function sourceReferences(node: {
  kind?: string;
  type?: string;
  monitorType?: unknown;
  source?: unknown;
  images?: unknown;
}): { kind: SourceNodeKind; source: string }[] {
  const kind =
    node.kind ??
    (node.type === 'listInput'
      ? 'input.list'
      : node.type === 'source'
        ? 'file'
        : node.type === 'monitor' && node.monitorType === 'report'
          ? 'monitor.report'
          : node.type);
  if (kind === 'monitor.report' && Array.isArray(node.images))
    return node.images.flatMap((image: unknown) =>
      image && typeof image === 'object' && 'source' in image && typeof image.source === 'string'
        ? [{ kind, source: image.source }]
        : []
    );
  return (kind === 'file' ||
    kind === 'input' ||
    kind === 'input.list' ||
    kind === 'request.http') &&
    typeof node.source === 'string' &&
    node.source
    ? [{ kind, source: node.source }]
    : [];
}
