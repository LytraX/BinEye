/** The server's tools, in the order it lists them */
import type { McpTool } from '../tool';
import { describeOp, findOps, readGuide } from './catalog';
import { describeDocumentTool, readValueTool, runDocumentTool } from './documents';

export const MCP_TOOLS: readonly McpTool[] = [
  findOps,
  describeOp,
  readGuide,
  describeDocumentTool,
  runDocumentTool,
  readValueTool,
];
