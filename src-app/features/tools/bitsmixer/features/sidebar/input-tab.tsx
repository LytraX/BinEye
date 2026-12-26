/**
 * The tab that edits an Input or a List (UI.md, "Editing in the sidebar"): the node's own field, as
 * large as the pane. While it's drawn the node only shows the value.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { InputNode, ListInputNode } from '@shared/tools/bitsmixer/projection/sheet';
import { INPUT_DEFAULT_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { isNode } from '@ui/owner-window';
import { useDragGone } from '@ui/use-drag-gone';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import {
  MonitorViewBox,
  useFittedBar,
  type ViewBox,
} from '@features/node-canvas/monitor-sidebar/monitor-view-box';
import {
  useEditorFocus,
  useEditorHere,
  type EditorPlace,
} from '@/bitsmixer/features/input-editor/editor-place';
import { InputField } from '@/bitsmixer/features/input-editor/input-field';
import { useInputFile } from '@/bitsmixer/features/input-editor/use-input-file';
import { ListLinesField } from '@/bitsmixer/features/lists/list-lines-field';
import { ListProblem } from '@/bitsmixer/features/lists/list-problem';
import { useListLines } from '@/bitsmixer/features/lists/use-list-lines';
import {
  draggedCount,
  draggingFiles,
  dropFiles,
} from '@/bitsmixer/features/sheets/bitsmixer-sheet/drop-files';
import styles from './input-tab.module.scss';

interface EditorProps<Node> {
  node: Node;
  place: EditorPlace;
  box: ViewBox;
}

function InputEditor({ node, place, box }: EditorProps<InputNode>) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement>(null);
  const engine = useNodeCanvasEngine();
  // How many files are dragged over it
  const [dropping, setDropping] = useState(0);
  const { fieldKey, field, fileInput, failure, load } = useInputFile(node, ref, place);
  useEditorHere(node.id, place);
  useFittedBar(ref, fieldKey);
  useDragGone(
    dropping > 0,
    target => isNode(target) && !!ref.current?.contains(target),
    () => setDropping(0)
  );

  return (
    <div
      ref={ref}
      className={styles.editor}
      onDragOver={e => {
        if (!draggingFiles(e)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        setDropping(draggedCount(e));
      }}
      onDragLeave={e => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(0);
      }}
      onDrop={e => {
        setDropping(0);
        if (!draggingFiles(e)) return;
        e.preventDefault();
        // Of a canvas that isn't shown the engine has no size
        const at = engine.getNodeRect(node.id) ?? { ...INPUT_DEFAULT_SIZE, x: node.x, y: node.y };
        dropFiles(e.dataTransfer, at, { rect: at, load });
      }}
    >
      <InputField
        key={fieldKey}
        {...field}
        place={place}
        width={box.width}
        height={box.height}
        notice={failure}
      />
      {fileInput}
      {dropping > 0 && (
        <div className={styles.dropping}>
          <span>
            {t(`tools.bitsmixer.sheet.${dropping > 1 ? 'dropOnInputMany' : 'dropOnInput'}`)}
          </span>
        </div>
      )}
    </div>
  );
}

function ListEditor({ node, place, box }: EditorProps<ListInputNode>) {
  const ref = useRef<HTMLDivElement>(null);
  const { field, problem, onRetry } = useListLines(node);
  const problemRef = useRef<HTMLDivElement>(null);
  const [problemHeight, setProblemHeight] = useState(0);
  useLayoutEffect(
    () => setProblemHeight(problemRef.current?.offsetHeight ?? 0),
    [problem, box.width]
  );
  useEditorHere(node.id, place);
  useEditorFocus(node.id, place, () =>
    field.readOnly ? null : ref.current?.querySelector('textarea')
  );
  return (
    <div ref={ref} className={styles.list}>
      <ListLinesField {...field} height={Math.max(0, box.height - problemHeight)} />
      {problem !== null && (
        <div ref={problemRef} className={styles.problem} data-bm-list-reason={node.id}>
          <ListProblem problem={problem} onRetry={onRetry} />
        </div>
      )}
    </div>
  );
}

export function InputTab({ node, place }: { node: InputNode | ListInputNode; place: EditorPlace }) {
  return (
    <MonitorViewBox id={node.id} kind={node.kind} wired fitsBar={false}>
      {box =>
        node.kind === 'input' ? (
          <InputEditor node={node} place={place} box={box} />
        ) : (
          <ListEditor node={node} place={place} box={box} />
        )
      }
    </MonitorViewBox>
  );
}
