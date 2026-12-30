/**
 * Why a document can't be read, opened or saved, in the app's words.
 */
import i18n from 'i18next';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { hasDesktopHost } from '@shared/tools/bitsmixer/client/desktop';
import type { ManifestReadError } from '@shared/format/bitsmixer';
import { LostValueError } from './lost-values';
import { inUseKey, isInUse, KeptUnread, refusedFile } from './reopen-reason';
import * as vs from './vscode-host';

/** Why a manifest can't be read, in the document's words */
export function readError(e: ManifestReadError): string {
  switch (e.code) {
    case 'newerVersion':
      return i18n.t('tools.bitsmixer.document.errors.newerVersion', { version: e.version });
    case 'invalidValue':
      return i18n.t('tools.bitsmixer.document.errors.invalidValue', { where: e.where });
    default:
      return i18n.t(`tools.bitsmixer.document.errors.${e.code}`);
  }
}

/** A document whose manifest can't be read: its text says why */
export class ManifestUnread extends Error {
  constructor(error: ManifestReadError) {
    super(readError(error));
    this.name = 'ManifestUnread';
  }
}

/** A Save As that failed after its file was chosen, which the browser had emptied: it's removed */
export class ChosenFileRemoved extends Error {
  constructor(
    readonly reason: unknown,
    readonly fileName: string
  ) {
    super('the document was not written, and the chosen file was removed');
    this.name = 'ChosenFileRemoved';
  }
}

/** A Save As into a file that couldn't be replaced as a whole: part of the document is in it */
export class PartWritten extends Error {
  constructor(
    readonly reason: unknown,
    readonly fileName: string
  ) {
    super('the document was written in part');
    this.name = 'PartWritten';
  }
}

/** A save that the user cancelled while it was written */
export class SaveStopped extends Error {
  constructor() {
    super('the save was cancelled');
    this.name = 'SaveStopped';
  }
}

/** A Save As into the document's own file, which the browser had emptied, cancelled before the end */
export class OwnFileEmptied extends Error {
  constructor(readonly fileName: string) {
    super('the document’s own file was left empty');
    this.name = 'OwnFileEmptied';
  }
}

/** A save with nobody to ask, over a file that another program has replaced: it's left alone */
export class ChangedOutside extends Error {
  constructor(readonly fileName: string) {
    super('another program has replaced the document’s file');
    this.name = 'ChangedOutside';
  }
}

/** A Save As whose file is whole, but which the document couldn't go on from: it stays on its own */
export class SavedNotOpened extends Error {
  constructor(
    readonly reason: unknown,
    readonly fileName: string
  ) {
    super('the document was written, and its new file did not open');
    this.name = 'SavedNotOpened';
  }
}

/**
 * A container's refusal, a host's or the engine's, in words (DOCUMENT.md, "Errors"): never the
 * error's own text, which goes to the log (a host's "this desktop host opens no documents" would
 * otherwise reach the toolbar as it is)
 */
export function docErrorText(error: unknown): string {
  // The save's guard: its own words, the node and its sheet
  if (error instanceof LostValueError || error instanceof ManifestUnread) return error.message;
  if (error instanceof ChosenFileRemoved) {
    const name = error.fileName;
    return `${docErrorText(error.reason)} ${i18n.t('tools.bitsmixer.document.chosenRemoved', { name })}`;
  }
  if (error instanceof PartWritten) {
    const name = error.fileName;
    return `${docErrorText(error.reason)} ${i18n.t('tools.bitsmixer.document.partWritten', { name })}`;
  }
  if (error instanceof SaveStopped) return i18n.t('tools.bitsmixer.document.stopped');
  if (error instanceof OwnFileEmptied)
    return i18n.t('tools.bitsmixer.document.ownEmptied', { name: error.fileName });
  if (error instanceof ChangedOutside)
    return i18n.t('tools.bitsmixer.document.changedOutside.text', { name: error.fileName });
  if (error instanceof SavedNotOpened) {
    const name = error.fileName;
    return `${i18n.t('tools.bitsmixer.document.savedNotOpened', { name })} ${docErrorText(error.reason)}`;
  }
  if (error instanceof KeptUnread) {
    console.warn('bitsmixer: the unsaved changes kept', error.reason);
    return i18n.t(`tools.bitsmixer.document.${error.isNewer ? 'keptNewer' : 'keptUnread'}`);
  }
  if (error instanceof BmError && error.code === 'document') {
    const key = `tools.bitsmixer.document.container.${String(error.reason)}`;
    return i18n.exists(key)
      ? i18n.t(key)
      : i18n.t('tools.bitsmixer.document.container.other', { code: String(error.reason) });
  }
  console.warn('bitsmixer: the document', error);
  if (error instanceof BmError && error.reason === 'save-stage-kept')
    return i18n.t('tools.bitsmixer.document.failed.save-stage-kept', {
      path: error.values?.path,
    });
  if (error instanceof BmError && error.reason === 'save-file-open')
    return i18n.t('tools.bitsmixer.document.failed.save-file-open');
  // Open in another BinEye window or tab: the same words wherever it's refused
  if (isInUse(error)) {
    return i18n.t(
      inUseKey(error, refusedFile(error), hasDesktopHost(globalThis) ? 'desktop' : 'web', 'failed')
    );
  }
  if (error instanceof BmError) {
    // A host's refusal keeps its own code as the reason (not-approved, not-found, ...)
    const byReason = `tools.bitsmixer.document.failed.${String(error.reason)}`;
    if (error.reason && i18n.exists(byReason)) return i18n.t(byReason);
  }
  if (error instanceof BmError || error instanceof vs.VscodeHostError) {
    const byCode = `tools.bitsmixer.document.failed.${error.code}`;
    if (i18n.exists(byCode)) return i18n.t(byCode);
  }
  // SecurityError: a picker that opened too long after the press
  if (
    error instanceof DOMException &&
    (error.name === 'NotAllowedError' || error.name === 'SecurityError')
  ) {
    return i18n.t('tools.bitsmixer.document.failed.notAllowed');
  }
  if (error instanceof DOMException && error.name === 'QuotaExceededError') {
    return i18n.t('tools.bitsmixer.document.failed.quota');
  }
  return i18n.t('tools.bitsmixer.document.failed.other');
}
