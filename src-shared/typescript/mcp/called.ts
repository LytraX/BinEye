/** A document a call names, whatever holds it: a file, or a window of BinEye that has it open */
import type { EmbeddedSourceDoc, ManifestDoc } from '../format/bitsmixer/schema';
import type { DocumentV2 } from '../format/words';
import type { ValueBytes } from '../headless/bitsmixer/embedded';
import type { OpenDocument } from '../headless/document';
import type { DrawnSizes } from '../tools/bitsmixer/edit/document-edits';

/** What an edit is made on */
export type Content =
  | {
      kind: 'bitsmixer';
      manifest: ManifestDoc;
      /** The sizes of the nodes a window has drawn */
      drawn?: DrawnSizes;
      /** A value the document embeds, whole; null when it can't be read */
      bytesOf: (ref: EmbeddedSourceDoc) => Promise<ValueBytes>;
    }
  | { kind: 'words'; document: DocumentV2; drawn?: DrawnSizes };

/** What an edit made of it: null when it changed nothing; `value` is for the tool's reply */
export interface Edited<T> {
  next: ManifestDoc | DocumentV2 | null;
  value: T;
}

export interface CalledDocument {
  /** The name of its file, or of the document in its window */
  name: string;
  /** Its file's full path, where it has one */
  path: string | null;
  /** What a reply says of it beside what it read */
  note: { openId?: string; open?: string };
  /** How it stands in its window now, after a change too; nothing of a file */
  inWindow(): { unsaved?: boolean; shown?: { id: string; name: string } };
  /** Read before the document: a change meanwhile makes an edit over it refused, never lost */
  revision(): string;
  /** With these environments of its variables in use, for what is read of it now */
  open(environments?: readonly string[]): OpenDocument;
  /**
   * Makes one change, all of it or none, on the document the agent read as `revision`. `edit` may
   * run more than once, on other states of the document; it throws when it can't be made. Gives the
   * revision the document has then. Throws a `ToolRefusal` when nothing was changed
   */
  change<T>(
    revision: string,
    edit: (content: Content) => Edited<T> | Promise<Edited<T>>
  ): Promise<{ revision: string; value: T }>;
}
