/** A document a call names, whatever holds it: a file, or a window of BinEye that has it open */
import type { OpenDocument } from '../headless/document';

export interface CalledDocument {
  /** The name of its file, or of the document in its window */
  name: string;
  /** Its file's full path, where it has one */
  path: string | null;
  /** What a reply says of it beside what it read */
  note: { openId?: string; open?: string };
  /** Read before the document: a change meanwhile makes an edit over it refused, never lost */
  revision(): string;
  open(): OpenDocument;
}
