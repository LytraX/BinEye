/** Every command, in the order the help lists them */
import type { Command } from './command';
import { describe } from './describe';
import { runDocument } from './run';

export const COMMANDS: readonly Command[] = [describe, runDocument];
