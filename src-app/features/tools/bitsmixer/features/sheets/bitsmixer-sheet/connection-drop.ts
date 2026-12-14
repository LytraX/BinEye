/** A dragged wire let go on the sheet: what it connects, or where it goes back */
import type { ConnectionDrop } from '@features/node-canvas/canvas/node-canvas';
import type { NodeCanvasEngine } from '@features/node-canvas/engine/node-canvas-engine';
import { samePort } from '@features/node-canvas/graph/edges';
import { dropRefusal } from '@/bitsmixer/stores/ports';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { insertParseJson, insertTextToNumber, parserFromEngine, parserNow } from './insert-parse';

/**
 * Connect where the sheet allows it; a wire dragged off an input and dropped elsewhere goes. A
 * bytes or text wire dropped on a Tree view gets a parser put between them: Parse
 * JSON, or Parse YAML or Parse TOML when the data clearly is one (insert-parse.ts). When
 * neither the file's name nor an Input's own bytes say, the engine's first bytes for the wire do,
 * and the parser comes a moment later. The wire uses the sockets it was drawn from and dropped on;
 * a picked-up wire dropped on its input's other socket moves there, the same wire.
 */
export function dropConnection(
  engine: NodeCanvasEngine,
  { from, to, pickedUp, sockets }: ConnectionDrop
) {
  const store = useSheetStore.getState();
  if (to) {
    if (pickedUp && samePort(pickedUp, to)) {
      store.connect(from, to, sockets);
      return;
    }
    const tryDrop = (parser?: string) => {
      const current = useSheetStore.getState();
      if (pickedUp) current.disconnect(pickedUp, from);
      if (current.connect(from, to, sockets)) return;
      const refusal = dropRefusal(useSheetStore.getState(), from, to);
      if (refusal?.kind === 'toNumber' && insertTextToNumber(engine, from, to, sockets)) return;
      if (
        refusal?.kind === 'parseJson' &&
        parser &&
        insertParseJson(engine, from, to.node, parser, sockets)
      )
        return;
      // Nothing took the wire: it's the one it was, with its converter's choices
      if (pickedUp) useSheetStore.setState({ edges: current.edges, nodes: current.nodes });
    };
    if (dropRefusal(store, from, to)?.kind === 'parseJson') {
      const parser = parserNow(store, from);
      if (parser) tryDrop(parser);
      else {
        const { loads, edges } = store;
        void parserFromEngine(from).then(op => {
          const current = useSheetStore.getState();
          if (current.loads === loads && current.edges === edges) tryDrop(op);
        });
      }
    } else tryDrop();
  } else if (pickedUp) {
    store.disconnect(pickedUp, from);
  }
}
