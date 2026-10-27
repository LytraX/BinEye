import {
  DocumentV2,
  DocumentV2Json,
  serializeDocument,
  toDocumentJson,
} from '@shared/format/document';

/** A Words document to save: v2 data, written through the document codec */
export class WordsDocument {
  constructor(public readonly data: DocumentV2) {}

  /** JSON data, as sent to VS Code (`updateDocument`) */
  toData(): DocumentV2Json {
    return toDocumentJson(this.data);
  }

  /** The file text */
  toFileData(): string {
    return serializeDocument(this.data);
  }
}
