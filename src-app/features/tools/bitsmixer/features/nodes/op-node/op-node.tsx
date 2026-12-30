/**
 * The op node (bitsmixer-nodes.md 4.1): one kind for every op, drawn from its spec (2.2, decision
 * 5). Top to bottom: the input rows (each with its port and its type glyph at the left edge, and
 * the size of what's wired in), the parameter rows in the spec's order (the advanced ones folded
 * under More options), and the result strip with the output's port at its right edge. Texts are
 * the op's (texts.en.json); nothing here is op-specific.
 */
import { defaultParams, isDefaultValue } from '@shared/tools/bitsmixer/projection/op-defaults';
import React, { memo, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { hintProps } from '@ui/controls/hint-tooltip';
import { NodeFold } from '../node-fold';
import { UnknownNode } from '@features/node-canvas/nodes/unknown-node';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import type { TranslationKey } from '@i18n';
import { opText, opTitle, outputName, specOf } from '@shared/tools/bitsmixer/ops';
import { sizedParam, type OpParam, type OpSpec } from '@shared/tools/bitsmixer/op-spec';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import type { OpNode as OpNodeModel } from '@shared/tools/bitsmixer/projection/sheet';
import { BmNodeFrame, type BmNodeProps } from '../bm-node-frame';
import { categoryColor } from '../category-colour';
import { ParamRow } from '../param-row';
import { ResultStrip } from '../result-strip';
import { nodePoint, usePortAnchors, useNodePortWiring, useVisiblePortRows } from '../node-ports';
import { takesListWhole } from '@shared/tools/bitsmixer/list-types';
import { QUERY_OP } from '@shared/tools/bitsmixer/record/record-facts';
import { passingPair } from '@shared/tools/bitsmixer/edit/bypass';
import { useParseErrorHighlight } from '@/bitsmixer/features/tree/parse-error-highlight';
import { itemsWord } from '@/bitsmixer/features/lists/list-strip';
import { useItemErrorHighlight } from '@/bitsmixer/features/lists/list-sources';
import { COMMENTS_PORT, CommentsStrip } from '../comments-strip';
import { DetectedNote } from '../detected-note';
import { ArchiveNote } from '../archive-note';
import { hasFrames, useDecodeFacts } from '@/bitsmixer/features/image/decode-facts';
import { DecodeView, OrientationNote } from '@/bitsmixer/features/image/decode-view';
import { TURN_OP, useTurnedBy } from '@/bitsmixer/features/image/turn-orientation';
import { SvgNotes } from '@/bitsmixer/features/image/svg-notes';
import { turnIntoDrawSvg } from '@/bitsmixer/features/sheets/bitsmixer-sheet/insert-parse';
import { AlphaNote, PREMULTIPLY } from '@/bitsmixer/features/image/alpha-note';
import { AnimationNote, ENCODE_ANIMATION } from '@/bitsmixer/features/image/animation-note';
import { ChannelsNote } from '@/bitsmixer/features/image/channels-note';
import { QrEncodingNote } from '@/bitsmixer/features/image/qr-note';
import { useQrFacts } from '@/bitsmixer/features/image/qr-facts';
import {
  CHANNELS_OP,
  DECODE_IMAGE,
  DECODE_LACKS,
  DRAW_SVG,
  PIXELS_TO_BYTES,
  READ_QR,
} from '@shared/tools/bitsmixer/projection/converters';
import { TemplateField } from '../template-editor';
import {
  nodeSpec,
  TEMPLATE_OP,
  templateSlotOf,
  templateSyntaxOf,
  templateTextOf,
} from '@shared/tools/bitsmixer/projection/template';
import { slotWord } from '@shared/tools/bitsmixer/projection/text-slots';
import { OP_NODE_MIN_WIDTH } from '@shared/tools/bitsmixer/edit/node-rows';
import { TEMPLATE_DEFAULT_SIZE, TEMPLATE_MIN_SIZE } from '@shared/tools/bitsmixer/edit/node-sizes';
import { useCornerResize } from '../use-corner-resize';
import { useChainValues, useShownDefinition, withChainValues } from '../promote-menu';
import { outputsShownOf } from '@shared/tools/bitsmixer/param-rows';
import { promotionOf } from '@/bitsmixer/stores/chain-actions';
import styles from '../bm-node.module.scss';
import { InputType } from './input-type';
import { PassLine } from './pass-line';
import {
  COMPARE_IMAGES,
  CompareNote,
  RASTER_OPERATION,
  RasterNote,
  whereText,
} from './pictures-note';
import { CONVOLVE } from '@shared/tools/bitsmixer/convolve-kernels';
import { HISTOGRAM, PIXELS_NOTE_OPS, PixelsNote } from './pixels-note';
import { MatchesStrip, QueryExpression, QueryStrips } from './query-strips';
import { TemplateSlots, TemplateWiresNotice } from './template-rows';

const ARCHIVE_NOTE_OPS = new Set(['compress.archive.list', 'compress.archive.extract']);
// Their errors say what the picture has, or how large it is, beside what was asked for
const LONG_ERROR_OPS: ReadonlySet<string> = new Set([
  DECODE_IMAGE,
  'image.bits.plane',
  'image.palette.set',
  'image.channels.join',
  'image.area.crop',
  TURN_OP,
  RASTER_OPERATION,
  COMPARE_IMAGES,
  ENCODE_ANIMATION,
  PIXELS_TO_BYTES,
  'image.file.encode',
  CONVOLVE,
]);
// An output that this picture just doesn't have: said quietly, not as an error
const ABSENT_ERRORS: ReadonlySet<string> = new Set([
  ...['noAlpha', 'notGrey', 'noPalette'].map(why => `${HISTOGRAM}.errors.${why}`),
  `${COMPARE_IMAGES}.errors.nothingDiffers`,
  ...DECODE_LACKS,
]);

function OpBody({
  node,
  spec,
  props,
}: {
  node: OpNodeModel;
  spec: OpSpec;
  props: BmNodeProps<OpNodeModel>;
}) {
  const { t } = useTranslation();
  // A parser's error at a byte: marked in the hex and text monitors on its input
  useParseErrorHighlight(node.id, node.op);
  // An item's error in a run per item: its bytes marked in the views of its list's source
  useItemErrorHighlight(node.id);
  const { wired, wiredOuts, types, perItem, leftOut } = useNodePortWiring(node.id);

  // The outputs drawn: one with visibleWhen while its parameter has the value (AES
  // encrypt's Tag, for GCM), and always while it's wired; an internal one never
  // A definition may leave a parameter at its default unsaved (a built-in chain's): shown as it.
  // Opened from an instance, a shown row's value is the instance's own where it sets one: the
  // rows, the outputs and the fields follow what the engine computes there
  const chainValues = useChainValues(node.id);
  const { params: shownParams, forms: shownForms } = useMemo(
    () => withChainValues({ ...defaultParams(spec), ...node.params }, node.forms, chainValues),
    [spec, node.params, node.forms, chainValues]
  );
  // Inside a chain's definition: its rows can be shown on the chain (promote-menu.tsx)
  const definition = useShownDefinition();
  // Decode image's frames: their rows show with a file that has some, and in a definition with no
  // file yet, where they are wired and shown on the chain
  const isDecode = spec.id === DECODE_IMAGE;
  const isDrawing = spec.id === DRAW_SVG;
  const decoded = useDecodeFacts((isDecode || isDrawing) && !perItem ? node.id : null);
  // A list of files has no facts of its own: the settings are for each file
  const anyFile = (definition !== null || perItem) && !decoded.facts;
  const isQr = spec.id === READ_QR;
  const many =
    (isDecode && (hasFrames(decoded.pick) || anyFile)) ||
    (isQr && (perItem || definition !== null));
  // Its Orientation, the same way, with a file that states one
  const oriented = isDecode && (decoded.file?.orientation !== undefined || anyFile);
  const turned = useTurnedBy(spec.id === TURN_OP ? node.id : null);
  const qr = useQrFacts(isQr && !perItem ? node.id : null);
  // Read QR's Code is one of those the picture has, while that is known
  const codes = useMemo(() => ({ first: 1, last: qr?.count ?? null }), [qr?.count]);
  const outputsShown = useMemo(
    () =>
      outputsShownOf(spec, shownParams, wiredOuts, many, oriented).filter(
        p => !isDecode || !leftOut.has(p.id) || wiredOuts.has(p.id)
      ),
    [spec, shownParams, wiredOuts, many, oriented, isDecode, leftOut]
  );

  const { locks, rows, drawnIds } = useVisiblePortRows(spec, shownParams, wired, wiredOuts, {
    open: !!node.advanced,
    many,
  });

  // Template's inputs are its slots, by name (projection/template.ts)
  const isTemplate = spec.id === TEMPLATE_OP;
  const syntax = templateSyntaxOf(shownParams);
  // The Template's corner: its width and its editor's height
  const corner = useCornerResize(
    node.id,
    {
      width: node.width ?? TEMPLATE_DEFAULT_SIZE.width,
      height: node.height ?? TEMPLATE_DEFAULT_SIZE.height,
    },
    TEMPLATE_MIN_SIZE
  );
  const inputs = nodeSpec(spec, shownParams).inputs;
  const anchorIds = useMemo(
    () => [
      ...inputs.map(p => p.id),
      ...spec.params.filter(p => p.port).map(p => p.id),
      ...spec.outputs.map(p => p.id),
    ],
    [spec, inputs]
  );
  const anchorRefs = usePortAnchors(anchorIds);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(() => {
    const tip = (port: string): { key: TranslationKey } => ({
      key: `tools.bitsmixer.ops.${spec.id}.ports.${port}.tooltip` as TranslationKey,
    });
    return [
      ...inputs.map(p =>
        isTemplate
          ? // A slot takes any value: its glyph is its wire's type
            nodePoint(p.id, 'receiver', 0.2, 'any', types.ins.get(p.id), {
              key: 'tools.bitsmixer.nodes.template.slot',
              values: { slot: slotWord(templateSlotOf(p.id) ?? p.id, syntax) },
            })
          : nodePoint(
              p.id,
              'receiver',
              0.2,
              p.type,
              types.ins.get(p.id),
              tip(p.id),
              true,
              takesListWhole(p),
              p.items
            )
      ),
      ...spec.params
        .filter(p => p.port && drawnIds.has(p.id))
        .map(p =>
          nodePoint(
            p.id,
            'receiver',
            0.5,
            p.port?.type,
            types.ins.get(p.id),
            {
              key: `tools.bitsmixer.ops.${spec.id}.params.${p.id}.tooltip` as TranslationKey,
            },
            true,
            !!p.port && takesListWhole(p.port)
          )
        ),
      ...outputsShown.map(p =>
        nodePoint(p.id, 'transmitter', 0.9, p.type, types.outs.get(p.id), tip(p.id))
      ),
    ];
  }, [spec, inputs, isTemplate, syntax, types, drawnIds, outputsShown]);

  // Bypassed: the pair the value goes through, drawn across; the other outputs give
  // no value
  const pair = passingPair(node);
  // What there is no value for is said quietly, not as an error. All frames says how many there
  // are: reading it for its row would decode every one of them
  const noValue = (port: string): string | undefined => {
    if (leftOut.has(port)) return t('tools.bitsmixer.list.noList');
    if (isDecode && port === 'all' && !wiredOuts.has(port))
      return decoded.pick ? itemsWord(t, 'image', decoded.pick.last) : '';
    if (!decoded.facts) return undefined;
    if (port === 'palette' && decoded.facts.colours === undefined)
      return opText(spec.id, 'errors.noPalette');
    if (port === 'delay' && decoded.facts.delay === undefined)
      return opText(spec.id, 'errors.noDelay');
    return undefined;
  };
  const idle = (port: string) => {
    const text = pair && port !== pair.to ? t('tools.bitsmixer.bypass.noValue') : noValue(port);
    return text === undefined ? {} : { idleText: text };
  };

  const isQuery = spec.id === QUERY_OP;
  // A node drawing two or more outputs names each; one alone says only its value
  const nameOf = (port: string) =>
    outputsShown.length > 1 ? outputName(spec.id, port) : undefined;
  // List archive and Extract file on Detect: the format found, on the first strip
  const archiveNote =
    ARCHIVE_NOTE_OPS.has(spec.id) && (shownParams.format ?? 'detect') === 'detect' ? (
      <ArchiveNote nodeId={node.id} />
    ) : null;
  // The Template's text and syntax are its editor, not rows
  const basic = rows.basic.filter(p => !(isTemplate && (p.id === 'template' || p.id === 'syntax')));
  // Folded, the ones that make the op do something else are still named
  const changed = rows.folded.filter(
    p => shownParams[p.id] !== undefined && !isDefaultValue(p, shownParams[p.id])
  );
  const row = (p: OpParam) =>
    isQuery && p.id === 'expression' ? (
      <div key={p.id} data-bm-param={p.id} data-node-canvas-port-row>
        <QueryExpression
          nodeId={node.id}
          value={shownParams[p.id]}
          wired={wired.has(p.id)}
          readOnly={chainValues.has(p.id)}
          labelRef={anchorRefs.get(p.id) as React.Ref<HTMLSpanElement>}
        />
      </div>
    ) : (
      <ParamRow
        key={p.id}
        ref={p.port ? (anchorRefs.get(p.id) as React.Ref<HTMLSpanElement>) : undefined}
        nodeId={node.id}
        opId={spec.id}
        param={sizedParam(spec, p, shownParams)}
        value={shownParams[p.id]}
        form={shownForms?.[p.id]}
        wiredFrom={wired.get(p.id) ?? null}
        lockedBy={locks.get(p.id) ?? null}
        given={turned?.get(p.id)}
        promotable={definition ? node : undefined}
        promotedAs={promotionOf(definition ?? undefined, node.id, p.id)?.name}
        onChain={
          chainValues.has(p.id) ? (chainValues.get(p.id)?.wired ? 'wired' : 'value') : undefined
        }
        pick={
          isDecode && p.id === 'frame'
            ? (decoded.pick ?? undefined)
            : isQr && p.id === 'code'
              ? codes
              : undefined
        }
      />
    );

  const bypassed = node.bypass === true;

  return (
    <BmNodeFrame
      {...props}
      title={opTitle(spec.id)}
      opId={spec.id}
      accent={categoryColor(spec.category)}
      minWidth={OP_NODE_MIN_WIDTH}
      {...(isTemplate ? { width: corner.width } : {})}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
      bypassed={bypassed}
      menuItems={
        isDecode && decoded.facts?.svg
          ? [
              {
                label: t('tools.bitsmixer.nodes.svg.turnInto', { op: opTitle(DRAW_SVG) }),
                onAction: () => turnIntoDrawSvg(node.id),
              },
            ]
          : undefined
      }
      underlay={
        pair ? (
          <PassLine fromRef={anchorRefs.get(pair.from)} toRef={anchorRefs.get(pair.to)} />
        ) : undefined
      }
    >
      <div className={styles.body}>
        {isTemplate && (
          <TemplateSlots
            nodeId={node.id}
            params={shownParams}
            syntax={syntax}
            types={types.ins}
            anchorRefs={anchorRefs}
          />
        )}
        {!isTemplate &&
          spec.inputs.map(p => (
            <div
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              className={styles.inputRow}
              data-node-canvas-port-row
            >
              <span className={styles.inputLabel}>{opText(spec.id, `ports.${p.id}.label`)}</span>
              <span className={styles.inputType}>
                <InputType
                  nodeId={node.id}
                  port={p.id}
                  type={
                    types.ins.get(p.id) ??
                    (p.type === 'list' ? `list<${p.items?.[0] ?? 'bytes'}>` : p.type)
                  }
                />
              </span>
            </div>
          ))}
        {basic.map(row)}
        {isTemplate && <TemplateWiresNotice params={node.params} />}
        {isTemplate && (
          <TemplateField
            nodeId={node.id}
            value={templateTextOf(shownParams)}
            syntax={syntax}
            height={corner.height}
            {...(definition ? { promotable: node } : {})}
          />
        )}
        {rows.options.length + rows.folded.length > 0 && (
          <NodeFold
            open={!!node.advanced}
            label={t(
              node.advanced
                ? 'tools.bitsmixer.nodes.fewerOptions'
                : 'tools.bitsmixer.nodes.moreOptions'
            )}
            summary={changed.map(p => opText(spec.id, `params.${p.id}.label`)).join(', ')}
            onToggle={() => useSheetStore.getState().setAdvanced(node.id, !node.advanced)}
          />
        )}
        {rows.options.map(row)}
        {isDecode && <DecodeView nodeId={node.id} opId={spec.id} state={decoded} />}
        {isDrawing && decoded.facts?.svg && (
          <SvgNotes facts={decoded.facts.svg} on={shownParams.on} />
        )}
        {spec.id === CHANNELS_OP && <ChannelsNote nodeId={node.id} params={shownParams} />}
        {PIXELS_NOTE_OPS.has(spec.id) && !bypassed && (
          <PixelsNote nodeId={node.id} op={spec.id} params={shownParams} />
        )}
        {spec.id === RASTER_OPERATION && !bypassed && (
          <RasterNote nodeId={node.id} params={shownParams} />
        )}
        {spec.id === COMPARE_IMAGES && <CompareNote nodeId={node.id} />}
        {spec.id === PREMULTIPLY && !perItem && !bypassed && (
          <AlphaNote nodeId={node.id} back={shownParams.direction === 'divide'} />
        )}
        {spec.id === ENCODE_ANIMATION && !perItem && !bypassed && (
          <AnimationNote nodeId={node.id} />
        )}
      </div>
      {isQuery ? (
        <QueryStrips nodeId={node.id} anchorRefs={anchorRefs} bypassed={pair !== null} />
      ) : (
        outputsShown.map(p =>
          // A parser's comments: their count on the port's row
          p.id === COMMENTS_PORT && p.type === 'record' ? (
            <CommentsStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              {...idle(p.id)}
            />
          ) : p.type === 'record' &&
            // The first record output is the matches the Count counts: List archive's Archive
            // output, a second record, is one object of its own
            !isQr &&
            p.id === spec.outputs.find(o => o.type === 'record')?.id &&
            spec.outputs.some(o => o.id === 'count' && o.type === 'number') ? (
            <MatchesStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              port={p.id}
              name={nameOf(p.id)}
              first={p.id === spec.outputs[0].id}
              // List archive on Detect: the format found, on its first strip
              {...(p.id === spec.outputs[0].id && archiveNote ? { note: archiveNote } : {})}
              {...idle(p.id)}
            />
          ) : (
            <ResultStrip
              key={p.id}
              ref={anchorRefs.get(p.id) as React.Ref<HTMLDivElement>}
              nodeId={node.id}
              opId={spec.id}
              name={nameOf(p.id)}
              // Each output its own value: another output than the first is read by
              // its own window (Find all's Values and Count, Find bytes' Matches)
              {...(p.id !== spec.outputs[0].id ? { port: p.id } : {})}
              {...(p.previewSummary ? { previewSummary: p.previewSummary } : {})}
              {...(LONG_ERROR_OPS.has(spec.id) ? { errorOnTwoLines: true } : {})}
              absentErrors={ABSENT_ERRORS}
              {...(spec.id === COMPARE_IMAGES && p.id === 'where' ? { recordText: whereText } : {})}
              {...idle(p.id)}
              // Decode text on Detect: the encoding it picked
              {...(spec.id === 'text.encoding.decode' && node.params.encoding === 'detect'
                ? { note: <DetectedNote nodeId={node.id} /> }
                : {})}
              {...(isDecode && p.id === 'orientation' && decoded.file
                ? { note: <OrientationNote file={decoded.file} /> }
                : {})}
              {...(isQr && p.id === 'text' ? { note: <QrEncodingNote facts={qr} /> } : {})}
              // List archive and Extract file on Detect: the format found
              {...(p.id === spec.outputs[0].id && archiveNote ? { note: archiveNote } : {})}
              // JWT Decode's claims are read, never checked
              {...(spec.id === 'token.jwt.decode' && p.id === 'payload'
                ? {
                    note: (
                      <span
                        className={styles.stripNote}
                        {...hintProps({ state: t('tools.bitsmixer.nodes.unverified.hint') })}
                      >
                        {t('tools.bitsmixer.nodes.unverified.note')}
                      </span>
                    ),
                  }
                : {})}
            />
          )
        )
      )}
      {isTemplate && (
        <span
          data-node-control
          className={styles.resize}
          data-export="skip"
          aria-label={t('tools.bitsmixer.nodes.input.resize')}
          {...hintProps({ help: t('tools.bitsmixer.nodes.input.resize') })}
          onMouseDown={corner.onResizeDown}
          data-bm-template-resize
        />
      )}
    </BmNodeFrame>
  );
}

function OpNodeComponent(props: BmNodeProps<OpNodeModel>) {
  const { node } = props;
  const { t } = useTranslation();
  const spec = specOf(node.op);
  if (!spec) {
    // An op this build doesn't know: an opaque frame, kept as it is (D7)
    return (
      <UnknownNode
        {...props}
        kindName={node.op}
        text={t('tools.bitsmixer.nodes.unknownOp', { op: node.op })}
      />
    );
  }
  return <OpBody node={node} spec={spec} props={props} />;
}

export const OpNode = memo(OpNodeComponent);
