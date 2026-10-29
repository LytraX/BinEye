// Logs only outside production: `enableLogging` is called on activation with the extension's mode
let isDevelopment = false;

export function enableLogging(enabled: boolean): void {
  isDevelopment = enabled;
}

// Create a type that matches the Console interface
type Logger = Console;

// Create the logger using a Proxy
const logger = new Proxy({} as Logger, {
  get(_target, prop: string | symbol) {
    // If not in development mode, return a no-op function
    if (!isDevelopment) {
      return () => {
        /* empty */
      };
    }

    // If in development mode, proxy to the actual console method
    // eslint-disable-next-line no-console
    const consoleProp = console[prop as keyof Console];

    // If it's a function, wrap it to add [APP] prefix
    if (typeof consoleProp === 'function') {
      return (...args: unknown[]) => {
        // If the first argument is a string, prepend [BinEye]
        if (typeof args[0] === 'string') {
          args[0] = `[BinEye] ${args[0]}`;
        }
        return (consoleProp as (...args: unknown[]) => void).apply(console, args);
      };
    }

    // For non-function properties, return them as-is
    return consoleProp;
  },
});

export { logger };
