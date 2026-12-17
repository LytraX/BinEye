/** The version of BinEye, put in by the bundle (scripts/cli/build-script.mjs) */
declare const BINEYE_VERSION: string | undefined;

export const VERSION = typeof BINEYE_VERSION === 'string' ? BINEYE_VERSION : 'dev';
