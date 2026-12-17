/** Where the program writes: results to stdout, everything about them to stderr */

export function print(text: string): void {
  bineyeHost.write('stdout', text);
}

/** A line for whoever runs the program, not for what reads its results */
export function tell(...lines: readonly string[]): void {
  bineyeHost.write('stderr', `${lines.join('\n')}\n`);
}
