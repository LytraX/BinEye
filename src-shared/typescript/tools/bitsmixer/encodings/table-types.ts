/** A row of the generated encoding table (tables.gen.ts, gen-tables.ts) */
export interface EncodingTableRow {
  id: string;
  /** Its name in menus: `Greek (Windows-1253)` */
  name: string;
  /** Its name on a chip: `WIN-1253` */
  short: string;
  /** Its group in the encoding picker */
  group:
    | 'unicode'
    | 'iso-8859'
    | 'windows'
    | 'mac'
    | 'dos'
    | 'koi8'
    | 'japanese'
    | 'chinese'
    | 'korean'
    | 'thai';
  kind:
    | 'utf-8'
    | 'utf-16le'
    | 'utf-16be'
    | 'utf-32le'
    | 'utf-32be'
    | 'single'
    | 'shift_jis'
    | 'euc-jp'
    | 'iso-2022-jp'
    | 'gbk'
    | 'gb18030'
    | 'big5'
    | 'euc-kr';
  /**
   * A single-byte encoding's upper half: bytes 0x80 to 0xFF's code points, 4 hex digits each
   * (fffd: the byte isn't defined). null for the UTF encodings.
   */
  upper: string | null;
  /** Its WHATWG labels, for the picker's search (absent on the entries that list none) */
  labels?: readonly string[];
}
