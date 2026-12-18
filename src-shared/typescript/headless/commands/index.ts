/** Every command, in the order the help lists them */
import type { Command } from './command';
import { describe } from './describe';
import { mcp } from './mcp';
import { ops } from './ops';
import { runDocument } from './run';

export const COMMANDS: readonly Command[] = [describe, runDocument, ops, mcp];
