/** Characters no file system takes in a name, and the controls */
// eslint-disable-next-line no-control-regex
export const UNSAFE = /[\u0000-\u001f\u007f<>:"/\\|?*]+/g;

export const DEVICE_NAME = /^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:[ .]|$)/i;

/** A portable folder entry name, checked again by the host that opens it. */
export function isSaveEntryName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name.length <= 240 &&
    name === name.trim() &&
    name === name.replace(UNSAFE, '') &&
    name.length > 0 &&
    !name.endsWith('.') &&
    !DEVICE_NAME.test(name)
  );
}
