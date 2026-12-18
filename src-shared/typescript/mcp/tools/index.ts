/** The server's tools, in the order it lists them */
import type { McpTool } from '../tool';
import { describeOp, findOps, readGuide } from './catalog';
import { describeDocumentTool, readValueTool, runDocumentTool } from './documents';
import { arrangeSheetTool, createDocumentTool, editDocumentTool, saveChainTool } from './edits';

export const MCP_TOOLS: readonly McpTool[] = [
  findOps,
  describeOp,
  readGuide,
  describeDocumentTool,
  runDocumentTool,
  readValueTool,
  createDocumentTool,
  editDocumentTool,
  arrangeSheetTool,
  saveChainTool,
];
