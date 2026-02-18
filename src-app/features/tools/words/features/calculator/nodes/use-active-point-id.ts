import { useMemo } from 'react';
import { CalculatorNode } from '@shared/tools/words/domain/nodes';
import { extractActivePointId } from '../helpers/connection-helpers';

/**
 * Hook to extract the active connection point ID from a hovered point ID string
 * Memoized to avoid unnecessary string parsing on every render
 *
 * @param hoveredPointId - The hovered point ID string (format: "nodeId::pointId")
 * @param node - The node to check against
 * @param options - Optional configuration
 * @param options.checkConnection - Whether to verify the connection exists (default: true)
 * @returns The point ID if valid, null otherwise
 */
export function useActivePointId(
  hoveredPointId: string | null | undefined,
  node: CalculatorNode,
  options?: { checkConnection?: boolean }
): string | null {
  const checkConnection = options?.checkConnection;

  return useMemo(
    () => extractActivePointId(hoveredPointId, node, { checkConnection }),
    [hoveredPointId, node, checkConnection]
  );
}
