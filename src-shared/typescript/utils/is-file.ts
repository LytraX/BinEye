/**
 * Files and blobs of any window. One dropped or picked in the sidebar's own window is an instance of
 * that window's class, so `instanceof` this window's says it's none
 */
const tagOf = (x: unknown): string => Object.prototype.toString.call(x);

export const isFile = (x: unknown): x is File => tagOf(x) === '[object File]';

export const isBlob = (x: unknown): x is Blob => isFile(x) || tagOf(x) === '[object Blob]';
