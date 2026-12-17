/**
 * What the server needs of where it runs, and nothing else: a way to send a message, and a limit
 * on the time of the call under way. `bineye-cli mcp` gives them over stdio (headless/mcp-stdio.ts);
 * the app's pipe will give the same
 */
export interface McpTransport {
  /** Sends one message, a line of JSON */
  send(message: string): void;
}

export interface McpClock {
  /** From now on, the call under way may take this long; null once it has ended */
  limit(seconds: number | null): void;
}
