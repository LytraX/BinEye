import { create } from 'zustand';
import { proxyMap } from 'valtio/utils';
import { useSnapshot } from 'valtio';
import { BitIntResolution } from '@shared/tools/words/domain/blocks';
import {
  CalculatorNode,
  CalculatorNodeId,
  CalculatorNodeTypes,
  CalculatorNumberNodeData,
} from '@shared/tools/words/domain/nodes';
import { Point, SheetId } from '@shared/tools/words/domain/sheet';
import { SignMap } from '@shared/data-access/signmap';
import { BitInt } from '@shared/data-access/bitint';
import { isBitIntNumberNode, isReferencedNumberNode } from '@domain/utils';
import { CalculatorSheet } from '@data-access/calculatorsheet';
import { BitsSheetRecord } from '@data-access/bitssheet';
import { getNumberNodeIntValue } from '../features/calculator/helpers/node-value-helpers';
import { ConnectionState } from '../features/calculator/types/connections';
import { DragState } from '../features/calculator/types/dnd';
import { useSheetsStore } from './sheets-store';

const ENABLE_CALCULATOR_PERSISTENCE = true;
const ENABLE_MOUSE_POS_TRACKING = false;

interface MousePosition {
  x: number;
  y: number;
}

export interface BitsSheetReference extends Pick<BitsSheetRecord, 'id' | 'displayName'> {
  int: BitInt;
  signMap: SignMap;
}

interface MoreMenuContext {
  anchorEl: HTMLElement | null;
  node: CalculatorNode | null;
}

interface DropMenuContext {
  anchorEl: HTMLElement | null;
  dropPosition: Point | null;
}

interface CalculatorState {
  sheetId: SheetId;
  zoom: number;
  pan: Point;
  nodes: CalculatorNode[];
  bitsSheetReferences: Map<SheetId, BitsSheetReference>;
  connectionVersion: number; // Increments when connections/definitions change
  storedConnectionPoints: Record<string, Point> | undefined;

  // Interaction state
  dragState: DragState | null;
  connectionState: ConnectionState | null;
  mousePos: MousePosition | null;
  hoveredPointId: string | null;
  isPanning: boolean;
  panStart: Point | null;
  spacePressed: boolean;
  nodeZIndexStack: CalculatorNodeId[]; // Stack order for z-index (last = top)
  moreMenu: MoreMenuContext;
  numberLinkMenu: DropMenuContext;
  mapperMenu: DropMenuContext;
  selectorMenu: DropMenuContext;
  monitorMenu: DropMenuContext;
}

interface UpdateNodeIntOptions {
  keepResolution?: boolean;
}

interface CalculatorStore extends CalculatorState {
  // Sheet management
  reset(): void;
  setSheet: (sheet: CalculatorSheet) => void;

  // Zoom and pan
  setZoom: (zoom: number) => void;
  setPan: (pan: Point) => void;
  updateZoom: (delta: number, mouseX: number, mouseY: number, containerRect: DOMRect) => void;
  resetZoom: () => void;
  centerAndFit: (containerRect: DOMRect) => void;

  // Node management
  addNode: (node: CalculatorNode) => void;
  updateNodePosition: (nodeId: CalculatorNodeId, x: number, y: number) => void;
  finalizeNodePosition: (nodeId: CalculatorNodeId) => void;
  updateNumberNodeData: (
    nodeId: CalculatorNodeId,
    data: Partial<CalculatorNumberNodeData> | null
  ) => void;
  updateNumberNodeDataInt: (
    nodeId: CalculatorNodeId,
    int: BitInt | string | bigint | number | null,
    resolution?: BitIntResolution,
    options?: UpdateNodeIntOptions
  ) => void;
  updateNumberNodeReference: (
    nodeId: CalculatorNodeId,
    data: Partial<BitsSheetRecord>,
    options?: UpdateNodeIntOptions
  ) => void;
  updateNodeInputCount: (nodeId: CalculatorNodeId, inputCount: number) => void;
  updateMonitorNodeConverters: (nodeId: CalculatorNodeId, converters: string[]) => void;
  updateMonitorNodeSigned: (nodeId: CalculatorNodeId, signed: boolean) => void;
  removeNode: (nodeId: CalculatorNodeId) => void;

  // Connection points
  updateConnectionPoints: (connectionPoints: Record<string, Point>) => void;

  // Connection management
  connectNodes: (
    fromNodeId: string,
    fromPointId: string,
    toNodeId: string,
    toPointId: string
  ) => void;
  disconnectPoint: (nodeId: string, pointId: string) => void;
  unlinkConnectionPoint: (
    nodeId: string,
    pointId: string,
    options?: { removeConnection?: boolean }
  ) => void;
  disconnectTransmitterConnection: (
    transmitterNodeId: string,
    transmitterPointId: string,
    receiverNodeId: string,
    receiverPointId: string
  ) => void;

  // Interaction state
  setDragState: (state: DragState | null) => void;
  setConnectionState: (state: ConnectionState | null) => void;
  setMousePos: (pos: MousePosition | null) => void;
  setHoveredPointId: (id: string | null) => void;
  setIsPanning: (isPanning: boolean) => void;
  setPanStart: (pos: Point | null) => void;
  setSpacePressed: (pressed: boolean) => void;
  bringNodeToFront: (nodeId: CalculatorNodeId) => void;
  getNodeZIndex: (nodeId: CalculatorNodeId) => number;
  showMoreMenu: (anchorEl: HTMLElement, node: CalculatorNode) => void;
  hideMoreMenu: () => void;
  showNumberLinkMenu: (anchorEl: HTMLElement, dropPosition?: Point) => void;
  hideNumberLinkMenu: () => void;
  showMapperMenu: (anchorEl: HTMLElement, dropPosition?: Point) => void;
  hideMapperMenu: () => void;
  showSelectorMenu: (anchorEl: HTMLElement, dropPosition?: Point) => void;
  hideSelectorMenu: () => void;
  showMonitorMenu: (anchorEl: HTMLElement, dropPosition?: Point) => void;
  hideMonitorMenu: () => void;
  clipboardCopyNumberNode: (node: CalculatorNode) => Promise<void>;
  linkNumberNodeToBitsSheet: (
    nodeId: CalculatorNodeId,
    sheetId: SheetId,
    options?: { updateNode?: boolean }
  ) => void;
  unlinkNumberNode: (nodeId: CalculatorNodeId) => void;
}

const initialCalculatorState: () => CalculatorState = () => ({
  sheetId: '',
  zoom: 1,
  pan: { x: 0, y: 0 },
  nodes: [],
  bitsSheetReferences: proxyMap(new Map()),
  connectionVersion: 0,
  storedConnectionPoints: undefined,
  dragState: null,
  connectionState: null,
  mousePos: null,
  hoveredPointId: null,
  isPanning: false,
  panStart: null,
  spacePressed: false,
  nodeZIndexStack: [],
  moreMenu: { anchorEl: null, node: null },
  numberLinkMenu: { anchorEl: null, dropPosition: null },
  mapperMenu: { anchorEl: null, dropPosition: null },
  selectorMenu: { anchorEl: null, dropPosition: null },
  monitorMenu: { anchorEl: null, dropPosition: null },
});

export const useCalculatorStore = create<CalculatorStore>((set, get) => ({
  ...initialCalculatorState(),

  reset() {
    set(initialCalculatorState());
  },

  setSheet(sheet) {
    const nodeZIndexStack = sheet.nodes.map(node => node.id);
    set(state => {
      state.bitsSheetReferences.clear();
      sheet.nodes.forEach(node => {
        if (isReferencedNumberNode(node)) {
          const sheet = useSheetsStore.getState().sheets.get(node.refId);

          if (sheet?.isNumberSheet()) {
            state.bitsSheetReferences.set(sheet.id, {
              id: sheet.id,
              int: new BitInt(sheet.int, sheet.intResolution),
              displayName: sheet.displayName,
              signMap: SignMap.fromMap(sheet.signMap),
            });
          }
        }
      });
      return {
        sheetId: sheet.id,
        nodes: sheet.nodes,
        zoom: sheet.zoom,
        pan: sheet.pan,
        storedConnectionPoints: sheet.connectionPoints, // Load cached connection points from sheet
        nodeZIndexStack,
      };
    });
  },

  // Zoom and pan
  setZoom(zoom) {
    const { sheetId } = get();
    set({ zoom });
    useSheetsStore
      .getState()
      .updateCalculatorSheet(sheetId, { zoom }, { store: ENABLE_CALCULATOR_PERSISTENCE });
  },

  setPan(pan) {
    const { sheetId } = get();
    set({ pan });
    useSheetsStore
      .getState()
      .updateCalculatorSheet(sheetId, { pan }, { store: ENABLE_CALCULATOR_PERSISTENCE });
  },

  updateZoom(delta, mouseX, mouseY, containerRect) {
    const { sheetId, zoom, pan } = get();
    let newZoom = Math.max(0.1, Math.min(5, zoom * delta));

    if (newZoom >= 0.95 && newZoom <= 1.05) {
      newZoom = 1;
    }

    const mouseXRelative = mouseX - containerRect.left;
    const mouseYRelative = mouseY - containerRect.top;

    const newPan = {
      x: mouseXRelative - (mouseXRelative - pan.x) * (newZoom / zoom),
      y: mouseYRelative - (mouseYRelative - pan.y) * (newZoom / zoom),
    };

    set({ zoom: newZoom, pan: newPan });
    useSheetsStore
      .getState()
      .updateCalculatorSheet(
        sheetId,
        { zoom: newZoom, pan: newPan },
        { store: ENABLE_CALCULATOR_PERSISTENCE }
      );
  },

  resetZoom() {
    const { sheetId } = get();
    set({ zoom: 1, pan: { x: 0, y: 0 } });
    useSheetsStore
      .getState()
      .updateCalculatorSheet(
        sheetId,
        { zoom: 1, pan: { x: 0, y: 0 } },
        { store: ENABLE_CALCULATOR_PERSISTENCE }
      );
  },

  centerAndFit(containerRect) {
    const { sheetId, nodes } = get();
    if (nodes.length === 0) return;

    const padding = 100;
    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;

    // Assume node dimensions (can be refined later)
    const nodeWidth = 140;
    const nodeHeight = 120;

    nodes.forEach(node => {
      minX = Math.min(minX, node.x - nodeWidth / 2);
      minY = Math.min(minY, node.y - nodeHeight / 2);
      maxX = Math.max(maxX, node.x + nodeWidth / 2);
      maxY = Math.max(maxY, node.y + nodeHeight / 2);
    });

    const contentWidth = maxX - minX + padding * 2;
    const contentHeight = maxY - minY + padding * 2;

    const scaleX = containerRect.width / contentWidth;
    const scaleY = containerRect.height / contentHeight;
    const newZoom = Math.min(scaleX, scaleY, 2);

    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;

    const newPan = {
      x: containerRect.width / 2 - centerX * newZoom,
      y: containerRect.height / 2 - centerY * newZoom,
    };

    set({ zoom: newZoom, pan: newPan });
    useSheetsStore
      .getState()
      .updateCalculatorSheet(
        sheetId,
        { zoom: newZoom, pan: newPan },
        { store: ENABLE_CALCULATOR_PERSISTENCE }
      );
  },

  // Node management
  addNode(node) {
    const { sheetId } = get();
    set(state => {
      const newNodes = [...state.nodes, node];
      const nodeZIndexStack = [...state.nodeZIndexStack, node.id];

      if (node.type === CalculatorNodeTypes.Number && isReferencedNumberNode(node)) {
        get().linkNumberNodeToBitsSheet(node.id, node.refId, { updateNode: false });
      }

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, nodeZIndexStack };
    });
  },

  updateNodePosition(nodeId, x, y) {
    set(state => {
      const newNodes = state.nodes.map(node => (node.id === nodeId ? { ...node, x, y } : node));
      return { nodes: newNodes };
    });
  },

  finalizeNodePosition(_nodeId) {
    const { sheetId, nodes } = get();
    useSheetsStore
      .getState()
      .updateCalculatorSheet(sheetId, { nodes }, { store: ENABLE_CALCULATOR_PERSISTENCE });
  },

  updateConnectionPoints(connectionPoints) {
    const { sheetId } = get();
    set({ storedConnectionPoints: connectionPoints });
    // Persist to sheet for fast tab switching without re-measurement
    useSheetsStore
      .getState()
      .updateCalculatorSheet(
        sheetId,
        { connectionPoints },
        { store: ENABLE_CALCULATOR_PERSISTENCE }
      );
  },

  updateNumberNodeData(nodeId, data) {
    const { sheetId } = get();
    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId && node.type === CalculatorNodeTypes.Number) {
          if (data === null) {
            const { data: _, ...rest } = node;
            return rest;
          }

          const currentData = node.data ?? { int: new BitInt(0, 32), signMap: new SignMap() };
          const { int, signMap } = data;

          // Create new data object (immutable update)
          const newData = {
            int: int !== undefined ? int : currentData.int,
            signMap: currentData.signMap,
          };

          // Update signMap if provided (create new instance to avoid mutations)
          if (signMap !== undefined) {
            const newSignMap = new SignMap();
            newSignMap.setMap(signMap.getMap());
            newData.signMap = newSignMap;
          }

          return { ...node, data: newData };
        }
        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes };
    });
  },

  updateNumberNodeReference(nodeId, data, { keepResolution = false } = {}) {
    const { nodes, bitsSheetReferences } = get();

    const targetNode = nodes.find(n => n.id === nodeId);

    if (!isReferencedNumberNode(targetNode)) {
      console.warn('Target node is not a referenced number node');
      return;
    }

    const reference = bitsSheetReferences.get(targetNode.refId);

    if (!reference) {
      console.warn('Reference not found');
      return;
    }

    let int: bigint | undefined;

    if (data.int !== undefined) {
      if (keepResolution) {
        const bitint = new BitInt(data.int);
        reference.int.setWordOf(0, bitint.getResolution(), bitint.getValue());
        int = bitint.getValue();
      } else {
        reference.int = new BitInt(data.int, reference.int.getResolution());
        int = reference.int.getValue();
      }
    }

    if (data.signMap !== undefined) {
      reference.signMap.setMap(data.signMap);
    }

    bitsSheetReferences.set(targetNode.refId, { ...reference });

    useSheetsStore.getState().updateBitsSheet(targetNode.refId, { int, signMap: data.signMap });
  },

  updateNumberNodeDataInt(nodeId, int, resolution, { keepResolution = false } = {}) {
    const { sheetId } = get();

    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId && node.type === CalculatorNodeTypes.Number) {
          // Remove data if int is null
          if (int == null) {
            const { data: _, ...rest } = node;
            return rest;
          }

          // Normalize input to BitInt
          const inputBitInt =
            int instanceof BitInt
              ? int
              : new BitInt(int, resolution ?? node.data?.int?.getResolution?.() ?? 32);

          // Determine result based on keepResolution
          let resultInt: BitInt;
          if (keepResolution && node.data?.int) {
            const existingResolution = node.data.int.getResolution();
            resultInt = new BitInt(node.data.int.getValue(), existingResolution);
            resultInt.setWordOf(0, inputBitInt.getResolution(), inputBitInt.getValue());
          } else {
            resultInt = inputBitInt;
          }

          return {
            ...node,
            data: {
              int: resultInt,
              signMap: node.data?.signMap ?? new SignMap(),
            },
          };
        }
        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes };
    });
  },

  updateNodeInputCount(nodeId, inputCount) {
    const { sheetId } = get();
    set(state => {
      const targetNode = state.nodes.find(n => n.id === nodeId);
      if (!targetNode || targetNode.type !== CalculatorNodeTypes.Operation) {
        return state;
      }

      // Determine which input IDs will be removed
      const labels = ['a', 'b', 'c', 'd', 'e', 'f'];
      const oldInputCount = targetNode.inputCount ?? 2;
      const removedInputIds: string[] = [];

      if (inputCount < oldInputCount) {
        for (let i = inputCount; i < oldInputCount; i++) {
          removedInputIds.push(`input-${labels[i]}`);
        }
      }

      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId) {
          // Update the node with new input count
          const updatedNode = { ...node, inputCount };

          // Clean up connections to removed inputs
          if (removedInputIds.length > 0) {
            const updatedConnections = { ...updatedNode.connections };
            removedInputIds.forEach(inputId => {
              const connectionRef = updatedConnections[inputId];
              if (connectionRef && typeof connectionRef === 'string') {
                // This receiver had a connection, need to remove it from transmitter too
                const parts = connectionRef.split(':');
                if (parts.length === 2) {
                  const transmitterNodeId = parts[0];
                  const transmitterPointId = parts[1];

                  // Find and update the transmitter node
                  const transmitterNode = state.nodes.find(n => n.id === transmitterNodeId);
                  if (transmitterNode) {
                    const transmitterConnection = transmitterNode.connections[transmitterPointId];
                    if (Array.isArray(transmitterConnection)) {
                      // Will be handled in the transmitter node's map iteration
                    }
                  }
                }
                delete updatedConnections[inputId];
              }
            });
            return { ...updatedNode, connections: updatedConnections };
          }

          return updatedNode;
        }

        // Clean up transmitter nodes that had connections to removed inputs
        if (removedInputIds.length > 0) {
          const updatedConnections = { ...node.connections };
          let hasChanges = false;

          Object.entries(updatedConnections).forEach(([pointId, connection]) => {
            if (Array.isArray(connection)) {
              const filteredConnections = connection.filter(ref => {
                const parts = ref.split(':');
                if (parts.length === 2) {
                  const targetNodeId = parts[0];
                  const targetPointId = parts[1];
                  return !(targetNodeId === nodeId && removedInputIds.includes(targetPointId));
                }
                return true;
              });

              if (filteredConnections.length !== connection.length) {
                hasChanges = true;
                updatedConnections[pointId] =
                  filteredConnections.length > 0 ? filteredConnections : null;
              }
            }
          });

          if (hasChanges) {
            return { ...node, connections: updatedConnections };
          }
        }

        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, connectionVersion: state.connectionVersion + 1 };
    });
  },

  updateMonitorNodeConverters(nodeId, converters) {
    const { sheetId } = get();
    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId && node.type === CalculatorNodeTypes.Monitor) {
          return { ...node, converters };
        }
        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes };
    });
  },

  updateMonitorNodeSigned(nodeId, signed) {
    const { sheetId } = get();
    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId && node.type === CalculatorNodeTypes.Monitor) {
          return { ...node, signed };
        }
        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes };
    });
  },

  removeNode(nodeId) {
    const { sheetId } = get();
    set(state => {
      // Remove the node and clean up all connections referencing it
      const newNodes = state.nodes
        .filter(node => node.id !== nodeId)
        .map(node => {
          // Clean up connections
          const updatedConnections = { ...node.connections };

          Object.entries(updatedConnections).forEach(([pointId, connection]) => {
            if (connection === null || connection === undefined) return;

            if (Array.isArray(connection)) {
              // Transmitter - remove references to deleted node
              const filtered = connection.filter(ref => {
                const targetNodeId = ref.split(':')[0];
                return targetNodeId !== nodeId;
              });
              updatedConnections[pointId] = filtered.length > 0 ? filtered : null;
            } else if (typeof connection === 'string') {
              // Receiver - remove if it references the deleted node
              const sourceNodeId = connection.split(':')[0];
              if (sourceNodeId === nodeId) {
                updatedConnections[pointId] = null;
              }
            }
          });

          return { ...node, connections: updatedConnections };
        });

      const nodeZIndexStack = state.nodeZIndexStack.filter(id => id !== nodeId);

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, nodeZIndexStack };
    });
  },

  // Connection management
  connectNodes(fromNodeId, fromPointId, toNodeId, toPointId) {
    const { sheetId } = get();
    set(state => {
      // First, check if the receiver already has a connection
      const receiverNode = state.nodes.find(n => n.id === toNodeId);
      let oldTransmitterNodeId: string | null = null;
      let oldTransmitterPointId: string | null = null;

      if (receiverNode) {
        const existingConnection = receiverNode.connections[toPointId];
        if (existingConnection && typeof existingConnection === 'string') {
          const parts = existingConnection.split(':');
          if (parts.length === 2) {
            oldTransmitterNodeId = parts[0];
            oldTransmitterPointId = parts[1];
          }
        }
      }

      const newNodes = state.nodes.map(node => {
        let updatedNode = node;
        const updatedConnections = { ...node.connections };

        // Remove old connection from old transmitter's array (if exists)
        if (oldTransmitterNodeId && node.id === oldTransmitterNodeId && oldTransmitterPointId) {
          const connection = updatedConnections[oldTransmitterPointId];
          if (Array.isArray(connection)) {
            const oldTargetRef = `${toNodeId}:${toPointId}`;
            const filteredConnections = connection.filter(ref => ref !== oldTargetRef);
            updatedConnections[oldTransmitterPointId] =
              filteredConnections.length > 0 ? filteredConnections : null;
          }
        }

        // Add new connection to transmitter
        if (node.id === fromNodeId) {
          const currentConnection = updatedConnections[fromPointId];
          const targetRef = `${toNodeId}:${toPointId}`;

          if (currentConnection === null || currentConnection === undefined) {
            updatedConnections[fromPointId] = [targetRef];
          } else if (Array.isArray(currentConnection)) {
            if (!currentConnection.includes(targetRef)) {
              updatedConnections[fromPointId] = [...currentConnection, targetRef];
            }
          }
        }

        // Set new connection on receiver (replace old one)
        if (node.id === toNodeId) {
          updatedConnections[toPointId] = `${fromNodeId}:${fromPointId}`;
        }

        // Only create new object if connections changed
        if (updatedConnections !== node.connections) {
          updatedNode = { ...node, connections: updatedConnections };
        }

        return updatedNode;
      });
      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, connectionVersion: state.connectionVersion + 1 };
    });
  },

  disconnectPoint(nodeId, pointId) {
    const { sheetId } = get();
    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId) {
          return {
            ...node,
            connections: { ...node.connections, [pointId]: null },
          };
        }
        return node;
      });
      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, connectionVersion: state.connectionVersion + 1 };
    });
  },

  unlinkConnectionPoint(nodeId, pointId, { removeConnection = false } = {}) {
    const { sheetId } = get();
    set(state => {
      const newNodes = state.nodes.map(node => {
        // Remove the connection point from the target node
        if (node.id === nodeId) {
          const { [pointId]: _, ...remainingConnections } = node.connections;
          return {
            ...node,
            connections: remainingConnections,
          };
        }

        if (!removeConnection) return node;

        // Clean up all references to this connection point in other nodes
        const updatedConnections = { ...node.connections };
        let hasChanges = false;

        Object.entries(updatedConnections).forEach(([connPointId, connection]) => {
          if (connection === null || connection === undefined) return;

          if (Array.isArray(connection)) {
            // Transmitter - remove references to the removed point
            const filtered = connection.filter(ref => {
              const parts = ref.split(':');
              if (parts.length === 2) {
                const targetNodeId = parts[0];
                const targetPointId = parts[1];
                return !(targetNodeId === nodeId && targetPointId === pointId);
              }
              return true;
            });

            if (filtered.length !== connection.length) {
              hasChanges = true;
              updatedConnections[connPointId] = filtered.length > 0 ? filtered : null;
            }
          } else if (typeof connection === 'string') {
            // Receiver - remove if it references the removed point
            const parts = connection.split(':');
            if (parts.length === 2) {
              const sourceNodeId = parts[0];
              const sourcePointId = parts[1];
              if (sourceNodeId === nodeId && sourcePointId === pointId) {
                hasChanges = true;
                updatedConnections[connPointId] = null;
              }
            }
          }
        });

        if (hasChanges) {
          return { ...node, connections: updatedConnections };
        }

        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, connectionVersion: state.connectionVersion + 1 };
    });
  },

  disconnectTransmitterConnection(
    transmitterNodeId,
    transmitterPointId,
    receiverNodeId,
    receiverPointId
  ) {
    const { sheetId } = get();
    set(state => {
      const newNodes = state.nodes.map(node => {
        // Clear from transmitter's array
        if (node.id === transmitterNodeId) {
          const connection = node.connections[transmitterPointId];
          if (Array.isArray(connection)) {
            const targetRef = `${receiverNodeId}:${receiverPointId}`;
            const updatedConnections = connection.filter(ref => ref !== targetRef);
            return {
              ...node,
              connections: {
                ...node.connections,
                [transmitterPointId]: updatedConnections.length > 0 ? updatedConnections : null,
              },
            };
          }
        }
        // Clear from receiver's string
        else if (node.id === receiverNodeId) {
          return {
            ...node,
            connections: {
              ...node.connections,
              [receiverPointId]: null,
            },
          };
        }
        return node;
      });
      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          sheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes, connectionVersion: state.connectionVersion + 1 };
    });
  },

  // Interaction state
  setDragState(state) {
    set({ dragState: state });
  },

  setConnectionState(state) {
    set({ connectionState: state });
  },

  setMousePos(pos) {
    if (!ENABLE_MOUSE_POS_TRACKING) return;
    set({ mousePos: pos });
  },

  setHoveredPointId(id) {
    set({ hoveredPointId: id });
  },

  setIsPanning(isPanning) {
    set({ isPanning });
  },

  setPanStart(pos) {
    set({ panStart: pos });
  },

  setSpacePressed(pressed) {
    set({ spacePressed: pressed });
  },

  bringNodeToFront(nodeId) {
    set(state => {
      const nodeZIndexStack = state.nodeZIndexStack.filter(id => id !== nodeId);
      nodeZIndexStack.push(nodeId);
      return { nodeZIndexStack };
    });
  },

  getNodeZIndex(nodeId) {
    const { nodeZIndexStack } = get();
    const index = nodeZIndexStack.indexOf(nodeId);
    return index >= 0 ? index : 0;
  },

  showMoreMenu(anchorEl, node) {
    set({
      moreMenu: {
        anchorEl: get().moreMenu.anchorEl === anchorEl ? null : anchorEl,
        node,
      },
    });
  },

  hideMoreMenu() {
    set({
      moreMenu: {
        anchorEl: null,
        node: null,
      },
    });
  },

  showNumberLinkMenu(anchorEl, dropPosition) {
    set({
      numberLinkMenu: {
        anchorEl: get().numberLinkMenu.anchorEl === anchorEl ? null : anchorEl,
        dropPosition: dropPosition ?? null,
      },
    });
  },

  hideNumberLinkMenu() {
    set({
      numberLinkMenu: {
        anchorEl: null,
        dropPosition: null,
      },
    });
  },

  showMapperMenu(anchorEl, dropPosition) {
    set({
      mapperMenu: {
        anchorEl: get().mapperMenu.anchorEl === anchorEl ? null : anchorEl,
        dropPosition: dropPosition ?? null,
      },
    });
  },

  hideMapperMenu() {
    set({
      mapperMenu: {
        anchorEl: null,
        dropPosition: null,
      },
    });
  },

  showSelectorMenu(anchorEl, dropPosition) {
    set({
      selectorMenu: {
        anchorEl: get().selectorMenu.anchorEl === anchorEl ? null : anchorEl,
        dropPosition: dropPosition ?? null,
      },
    });
  },

  hideSelectorMenu() {
    set({
      selectorMenu: {
        anchorEl: null,
        dropPosition: null,
      },
    });
  },

  showMonitorMenu(anchorEl, dropPosition) {
    set({
      monitorMenu: {
        anchorEl: get().monitorMenu.anchorEl === anchorEl ? null : anchorEl,
        dropPosition: dropPosition ?? null,
      },
    });
  },

  hideMonitorMenu() {
    set({
      monitorMenu: {
        anchorEl: null,
        dropPosition: null,
      },
    });
  },

  async clipboardCopyNumberNode(node) {
    if (!isBitIntNumberNode(node) && !isReferencedNumberNode(node)) {
      return;
    }

    try {
      const { bitsSheetReferences } = get();
      const refNumber = node.refId ? (bitsSheetReferences.get(node.refId) ?? null) : null;
      const intValue = getNumberNodeIntValue(node, refNumber);
      const stringValue = intValue.toString();
      await navigator.clipboard.writeText(stringValue);
    } catch (error) {
      console.error('Failed to copy to clipboard:', error);
      // Silently fail - don't break the app
    }
  },

  linkNumberNodeToBitsSheet(nodeId, sheetId, { updateNode = true } = {}) {
    const { sheetId: calculatorSheetId, bitsSheetReferences } = get();

    // Get the bits sheet from the sheets store
    const sheet = useSheetsStore.getState().sheets.get(sheetId);

    if (!sheet?.isNumberSheet()) {
      console.warn('Sheet is not a number sheet');
      return;
    }

    // Add the sheet to bitsSheetReferences
    bitsSheetReferences.set(sheetId, {
      id: sheet.id,
      int: new BitInt(sheet.int, sheet.intResolution),
      displayName: sheet.displayName,
      signMap: SignMap.fromMap(sheet.signMap),
    });

    if (!updateNode) {
      return;
    }

    // Update the node to remove data and set refId
    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId && node.type === CalculatorNodeTypes.Number) {
          const { data: _, ...rest } = node;
          return { ...rest, refId: sheetId };
        }
        return node;
      });

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          calculatorSheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes };
    });
  },

  unlinkNumberNode(nodeId) {
    const { sheetId: calculatorSheetId, nodes, bitsSheetReferences } = get();

    // Find the node
    const targetNode = nodes.find(n => n.id === nodeId);

    if (!isReferencedNumberNode(targetNode)) {
      console.warn('Target node is not a referenced number node');
      return;
    }

    // Get the reference
    const reference = bitsSheetReferences.get(targetNode.refId);

    if (!reference) {
      console.warn('Reference not found');
      return;
    }

    // Update the node to set data and remove refId
    set(state => {
      const newNodes = state.nodes.map(node => {
        if (node.id === nodeId && node.type === CalculatorNodeTypes.Number) {
          const { refId: _, ...rest } = node;
          return {
            ...rest,
            data: {
              int: new BitInt(reference.int.getValue(), reference.int.getResolution()),
              signMap: SignMap.fromMap(reference.signMap.getMap()),
            },
          };
        }
        return node;
      });

      // Remove the reference from bitsSheetReferences
      state.bitsSheetReferences.delete(targetNode.refId);

      useSheetsStore
        .getState()
        .updateCalculatorSheet(
          calculatorSheetId,
          { nodes: newNodes },
          { store: ENABLE_CALCULATOR_PERSISTENCE }
        );
      return { nodes: newNodes };
    });
  },
}));

export function useCalculatorBitsSheetReferences(): Map<SheetId, BitsSheetReference> {
  const bitsSheetReferences = useCalculatorStore(state => state.bitsSheetReferences);
  const snapshot = useSnapshot(bitsSheetReferences);
  return snapshot;
}

export function useCalculatorBitsSheetReference(
  sheetId: SheetId | null | undefined
): BitsSheetReference | null {
  const bitsSheetReferences = useCalculatorStore(state => state.bitsSheetReferences);
  const snapshot = useSnapshot(bitsSheetReferences);
  return sheetId ? (snapshot.get(sheetId) ?? null) : null;
}

export function useCalculatorNodeMoreMenu() {
  const { anchorEl, node } = useCalculatorStore(state => state.moreMenu);
  const hideMoreMenu = useCalculatorStore(state => state.hideMoreMenu);
  return { anchorEl, node, hideMoreMenu };
}

export function useCalculatorNumberLinkMenu() {
  const { anchorEl, dropPosition } = useCalculatorStore(state => state.numberLinkMenu);
  const hideNumberLinkMenu = useCalculatorStore(state => state.hideNumberLinkMenu);
  return { anchorEl, dropPosition, hideNumberLinkMenu };
}

export function useCalculatorMapperMenu() {
  const { anchorEl, dropPosition } = useCalculatorStore(state => state.mapperMenu);
  const hideMapperMenu = useCalculatorStore(state => state.hideMapperMenu);
  return { anchorEl, dropPosition, hideMapperMenu };
}

export function useCalculatorSelectorMenu() {
  const { anchorEl, dropPosition } = useCalculatorStore(state => state.selectorMenu);
  const hideSelectorMenu = useCalculatorStore(state => state.hideSelectorMenu);
  return { anchorEl, dropPosition, hideSelectorMenu };
}

export function useCalculatorMonitorMenu() {
  const { anchorEl, dropPosition } = useCalculatorStore(state => state.monitorMenu);
  const hideMonitorMenu = useCalculatorStore(state => state.hideMonitorMenu);
  return { anchorEl, dropPosition, hideMonitorMenu };
}
