/**
 * The calculator's popover on empty canvas: a new wire let go there offers the nodes that take it
 * (drop-to-add), a right-click offers them all (quick add). A Number Link asks for its number sheet
 * at the point before it's added, as from the sidebar.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Point } from '@shared/domain/geometry';
import { useTranslation } from '@i18n';
import { virtualAnchor } from '@ui/menu/virtual-anchor';
import {
  dropDirection,
  heldCorner,
  landingSocket,
  placeLanding,
  socketsOfDrop,
} from '@features/node-canvas/canvas/drop-place';
import { onEmptyCanvas } from '@features/node-canvas/canvas/empty-canvas';
import type { DropOnEmpty } from '@features/node-canvas/canvas/node-canvas';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { DropAddPopover } from '@features/node-canvas/picker/drop-add-popover';
import { searchSidebarEntries } from '@features/node-canvas/picker/ops-sidebar-search';
import type { PaletteEntry } from '@/words/features/calculator/node-types/palette';
import { wireWords } from '@/words/features/calculator/nodes/port-hover';
import { getCalculatorNodes, useCalculatorStore } from '@/words/stores/calculator-store';
import { useDocumentStore } from '@/words/stores/document-store';
import { finishHistoryPlacement, holdHistory } from '@/words/stores/history';
import { useActiveSheetId } from '@/words/stores/sheet-hooks';
import { currentEdges } from './connection-drop';
import { dropCandidates, everyCandidate, wiresTo, type CalculatorDropEntry } from './drop-add';
import { NumberSheetMenu, type NumberSheetAnchor } from './number-sheet-menu';
import { calculatorEntries } from './sidebar-entries';

/** How long a new node's step stays open for its place (ms): it's measured at its first frame */
const PLACE_WAIT = 500;

/** Where the popover was opened, and the wire let go there, if one was */
interface Ask {
  world: Point;
  client: Point;
  drop: DropOnEmpty | null;
}

/** A Number Link chosen, waiting for its number sheet */
interface LinkAsk extends Ask {
  palette: PaletteEntry;
  anchor: NumberSheetAnchor;
}

/**
 * Add the chosen node where it was asked: with a wire, wired by it, its socket on the point; without
 * one, as an entry of the sidebar dropped there. The node and its wire are one change of the
 * document; its exact place is known once it's measured, and follows as a second. Both are one step
 * of the history.
 */
export function addAt(
  engine: NodeCanvasEngine,
  world: Point,
  drop: DropOnEmpty | null,
  palette: PaletteEntry,
  sheetId: string | null
) {
  const store = useCalculatorStore.getState();
  if (!drop) {
    store.addNode(palette.create(world, sheetId));
    return;
  }
  const node = palette.create(heldCorner(world, palette.minSize), sheetId);
  // Asked again: the sheet may have changed while the popover was open
  const [wire] = wiresTo(getCalculatorNodes(), currentEdges(), drop, node);
  if (!wire) return;
  const twin =
    landingSocket(drop.origin, world, dropDirection(drop), node.type !== 'reroute') === 'twin';
  const release = holdHistory();
  // A node that is never drawn is never placed
  const unplaced = setTimeout(release, PLACE_WAIT);
  store.addWiredNode(node, { from: wire.from, to: wire.to, sockets: socketsOfDrop(drop, twin) });

  const shown = store.sheetId;
  placeLanding(engine, wire.landing, twin, world, ({ x, y }) => {
    const now = useCalculatorStore.getState();
    const added = now.sheetId === shown && getCalculatorNodes().find(n => n.id === node.id);
    if (added && (added.x !== x || added.y !== y))
      finishHistoryPlacement(node.id, () => now.updateNodePosition(node.id, x, y));
    clearTimeout(unplaced);
    release();
    if (added) engine.revealHeader(node.id);
  });
}

export function useDropAdd() {
  const { t } = useTranslation();
  const engine = useNodeCanvasEngine();
  const entries = useMemo(() => calculatorEntries(t), [t]);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [link, setLink] = useState<LinkAsk | null>(null);

  const activeSheetId = useActiveSheetId();
  useEffect(() => {
    setAsk(null);
    setLink(null);
  }, [activeSheetId]);

  // The wire's node is gone, with an undone step or VS Code's text: there is nothing to wire
  const wired = (ask ?? link)?.drop?.port.node;
  useEffect(() => {
    if (wired === undefined) return;
    return useDocumentStore.subscribe(() => {
      if (getCalculatorNodes().some(node => node.id === wired)) return;
      setAsk(null);
      setLink(null);
    });
  }, [wired]);

  const onDropOnEmpty = useCallback(
    (drop: DropOnEmpty) => setAsk({ world: drop.world, client: drop.client, drop }),
    []
  );
  const onContextMenu = useCallback(
    (e: React.MouseEvent) => {
      if (!onEmptyCanvas(e.target)) return;
      e.preventDefault();
      const client = { x: e.clientX, y: e.clientY };
      setLink(null);
      setAsk({ world: engine.screenToWorld(client.x, client.y), client, drop: null });
    },
    [engine]
  );

  const offered = useMemo(() => {
    if (!ask) return [];
    return ask.drop
      ? dropCandidates(entries, getCalculatorNodes(), currentEdges(), ask.drop, t)
      : everyCandidate(entries);
  }, [ask, entries, t]);
  const rows = useMemo(() => offered.map(({ entry }) => entry), [offered]);

  const onCancel = useCallback(() => setAsk(null), []);
  const onPick = (entry: CalculatorDropEntry) => {
    const chosen = offered.find(candidate => candidate.entry.key === entry.key);
    setAsk(null);
    if (!ask || !chosen) return;
    if (chosen.palette.numberSheet)
      setLink({ ...ask, palette: chosen.palette, anchor: virtualAnchor(ask.client) });
    else addAt(engine, ask.world, ask.drop, chosen.palette, null);
  };

  const popover = (
    <>
      {ask && (
        <DropAddPopover
          // A new right-click while it's open starts over, its search empty
          key={`${ask.client.x},${ask.client.y}`}
          carrying={ask.drop ? wireWords(ask.drop.port) : undefined}
          entries={rows}
          at={ask.client}
          search={searchSidebarEntries}
          onPick={onPick}
          onCancel={onCancel}
        />
      )}
      {link && (
        <NumberSheetMenu
          anchor={link.anchor}
          onChoose={sheetId => addAt(engine, link.world, link.drop, link.palette, sheetId)}
          onClose={() => setLink(null)}
        />
      )}
    </>
  );
  return { onDropOnEmpty, onContextMenu, popover };
}
