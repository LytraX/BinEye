/** `export_sheet`: a sheet of an open document as a picture for the agent, or as a file */
import type { OpenDocument } from '../../headless/document';
import type { OutputFile } from '../../headless/commands/run-writes';
import { say } from '../../headless/texts';
import { finishWrite, startWrite, writeBytes, writeText } from '../document-writes';
import { fullPath } from '../documents';
import { askedFile, mayReplace, namedFile, resultMade } from '../into-files';
import { placeCalled } from '../nodes';
import { IMAGES_MOST } from '../replies';
import { ToolRefusal, type McpTool } from '../tool';
import { documentGone } from './live';
import type { PictureFormat } from './messages';
import { refusal, type AppSession } from './session';
import { CALL_SECONDS, ERROR } from './windows';

/** A client shrinks a picture with a longer side than this, in pixels */
const SIDE_MOST = 1568;
const SCALE_MOST = 2;
/** Under this scale the text of the nodes can't be read for sure */
const READABLE_SCALE = 0.5;
/** The wait for the user and for the sheet's results, and a large picture drawn */
const PICTURE_SECONDS = 50;
/** The most nodes a picture is asked of by name */
const NODES_MOST = 500;

interface Asked {
  format: PictureFormat;
  scale?: number;
  /** Null for a picture in the reply */
  file: OutputFile | null;
}

/** What is asked for, refused before any window hears of it where it can't be */
function askedIn(args: Record<string, unknown>): Asked {
  const format = args.format as PictureFormat | undefined;
  const scale = args.scale as number | undefined;
  if (typeof args.file !== 'string') {
    if (format === 'svg' || scale !== undefined) throw refusal('pictureFile');
    return { format: 'png', file: null };
  }
  const path = bineyeHost.absolutePath(fullPath(args.file));
  const file = askedFile(args.file, path);
  const ending = /\.(svg|png)$/i.exec(path)?.[1].toLowerCase() as PictureFormat | undefined;
  if (!file.folder && (!ending || (format && format !== ending)))
    throw new ToolRefusal({
      key: 'mcp.app.pictureEnding',
      text: say('mcp.app.pictureEnding', { file: args.file }),
    });
  const made = (file.folder ? format : ending) ?? 'png';
  if (made === 'svg' && scale !== undefined) throw refusal('pictureScale');
  if (file.refused) {
    const { key, text = key } = file.refused;
    throw new ToolRefusal({ key, text });
  }
  // The folders' guard too, before the window draws anything
  const inside = file.folder ? namedFile(path, 'sheet', `.${made}`).path : path;
  bineyeHost.dropOutput(startWrite(inside, mayReplace(inside)));
  return { format: made, file, ...(made === 'png' ? { scale: scale ?? SCALE_MOST } : {}) };
}

function written(
  { folder, path }: OutputFile,
  sheet: string,
  format: PictureFormat,
  data: string
): string {
  const file = folder ? namedFile(path, sheet, `.${format}`).path : path;
  const output = startWrite(file, mayReplace(file));
  try {
    if (format === 'svg') writeText(output, file, data);
    else writeBytes(output, file, data);
  } catch (error) {
    bineyeHost.dropOutput(output);
    throw error;
  }
  finishWrite(output, file);
  resultMade(file);
  return file;
}

const exportSheet = (session: AppSession): McpTool => ({
  name: 'export_sheet',
  title: 'mcp.tools.export_sheet.title',
  description: 'mcp.tools.export_sheet.description',
  readOnly: false,
  destructive: false,
  seconds: () => CALL_SECONDS + PICTURE_SECONDS,
  inputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string', description: say('mcp.tools.export_sheet.document') },
      sheet: { type: 'string', description: say('mcp.tools.export_sheet.sheet') },
      nodes: {
        type: 'array',
        items: { type: 'string' },
        maxItems: NODES_MOST,
        description: say('mcp.tools.export_sheet.nodes'),
      },
      file: { type: 'string', description: say('mcp.tools.export_sheet.file') },
      format: {
        type: 'string',
        enum: ['png', 'svg'],
        description: say('mcp.tools.export_sheet.format'),
      },
      scale: {
        type: 'number',
        minimum: 1,
        maximum: 4,
        description: say('mcp.tools.export_sheet.scale'),
      },
    },
    required: ['document'],
    additionalProperties: false,
  }),
  outputSchema: () => ({
    type: 'object',
    properties: {
      document: { type: 'string' },
      openId: { type: 'string' },
      sheet: { type: 'object' },
      width: { type: 'integer' },
      height: { type: 'integer' },
      scale: { type: 'number' },
      file: { type: 'string' },
      text: { type: 'string' },
      error: ERROR,
    },
  }),
  call(args) {
    const { live } = session;
    const { format, scale, file } = askedIn(args);
    const openId = openIdOf(session, String(args.document));
    const opened = live.opened(openId);
    const { name, shown } = live.copy(openId);
    const nodes = (args.nodes ?? []) as string[];
    const place = placeIn(nodes, args.sheet, shown?.id, opened);
    const { id, name: sheet } = opened.graph().sheets.find(one => one.id === place.sheet) ?? {
      id: place.sheet,
      name: place.sheet,
    };
    const made = live.picture(
      openId,
      {
        ...{ ...place, format },
        ...(scale === undefined ? {} : { scale }),
        ...(file ? {} : { fit: { scale: SCALE_MOST, side: SIDE_MOST, bytes: IMAGES_MOST } }),
      },
      PICTURE_SECONDS
    );
    const { data, late, leftOut, ...size } = made;
    const path = file && written(file, sheet, format, data);
    const isSmall = !file && size.scale !== undefined && size.scale < READABLE_SCALE;
    const text = [
      ...(leftOut ? [say('mcp.tools.export_sheet.leftOut', { count: leftOut })] : []),
      ...(late ? [say('mcp.tools.export_sheet.late')] : []),
      ...(isSmall ? [say('mcp.tools.export_sheet.small')] : []),
      ...(scale !== undefined && size.scale !== undefined && size.scale < scale
        ? [say('mcp.tools.export_sheet.reduced')]
        : []),
    ].join(' ');
    return Promise.resolve({
      value: {
        ...{ document: name, openId, sheet: { id, name: sheet }, ...size },
        ...(path ? { file: path } : {}),
        ...(text ? { text } : {}),
      },
      ...(path ? {} : { content: [{ type: 'image', data, mimeType: 'image/png' }] }),
    });
  },
});

/** The sheet and nodes named. Names without a sheet are those of the sheet shown, where it has them */
function placeIn(
  nodes: string[],
  sheet: unknown,
  shown: string | undefined,
  opened: OpenDocument
): { sheet: string; nodes: string[] } {
  if (sheet !== undefined) return placeCalled(nodes, sheet, opened);
  if (shown === undefined && !nodes.length) throw refusal('pictureEmpty');
  if (shown === undefined) return placeCalled(nodes, undefined, opened);
  try {
    return placeCalled(nodes, shown, opened);
  } catch (error) {
    if (!nodes.length) throw error;
    try {
      return placeCalled(nodes, undefined, opened);
    } catch {
      throw error;
    }
  }
}

/** A file that isn't open has no picture: the sentence says what opens it */
function openIdOf(session: AppSession, given: string): string {
  try {
    return session.live.idOf(given);
  } catch (error) {
    const isPath = error instanceof ToolRefusal && error.error.key === 'mcp.app.documentGone';
    if (isPath && error.error.text === documentGone(given).error.text && /[\\/]/.test(given))
      throw refusal('pictureOpen');
    throw error;
  }
}

export const pictureTools = (session: AppSession): McpTool[] => [exportSheet(session)];
