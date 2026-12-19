/** What a tool of the server declares, and what a call of it gets and gives */
import type { TextKey } from '../headless/commands/command';
import type { JsonSchema } from './arguments';
import type { CalledDocument } from './called';

/** An error a tool answers with: its key, and the sentence an agent can pass on as it is */
export interface ToolError {
  key: string;
  text: string;
  values?: Record<string, string>;
}

/** An MCP content item of a tool's result, after the text that repeats its value: a picture */
export interface ToolContent {
  type: 'image';
  data: string;
  mimeType: string;
}

/** A tool's answer: its structured result, and what comes with it; or why there is none */
export type ToolAnswer =
  | { value: Record<string, unknown>; content?: ToolContent[] }
  | { error: ToolError };

/** A refusal or a mistake a tool throws, which its call answers as an error result */
export class ToolRefusal extends Error {
  readonly error: ToolError;

  constructor(error: ToolError) {
    super(error.text);
    this.error = error;
  }
}

/**
 * A wait of the call was ended: its time is over, the client cancelled it, or the user stopped the
 * agent. The server knows which, and says it
 */
export class CallEnded extends Error {}

/** One call under way */
export interface ToolCall {
  /** Runs when the call ends, however it ends: what it opened is let go */
  onEnd(release: () => void): void;
  /**
   * The document an argument names, by its file's path, or by its id where BinEye has it open.
   * `toChange`: one open in BinEye is changed there alone, so the user is asked for leave
   */
  document(given: string, toChange?: boolean): CalledDocument;
}

export interface McpTool {
  name: string;
  title: TextKey;
  description: TextKey;
  /** Built when they're listed: their descriptions are texts */
  inputSchema(): JsonSchema;
  outputSchema(): JsonSchema;
  /** Writes nothing at all */
  readOnly: boolean;
  /** May replace or remove what is there: none of ours does without the user */
  destructive: boolean;
  /** How long a call may take, when its arguments say; otherwise the server's default */
  seconds?(args: Record<string, unknown>): number | undefined;
  call(args: Record<string, unknown>, call: ToolCall): Promise<ToolAnswer>;
}
