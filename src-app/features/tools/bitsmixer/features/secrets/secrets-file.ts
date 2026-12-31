/**
 * The `.env` file that a document's secrets are read from, on the desktop (DOCUMENT.md,
 * "Security"). The host keeps which one it is, beside the *Save to file* destinations, and gives
 * its bytes; what is read goes into the secrets' store, which keeps the names in use. It's read when
 * the document opens, when it's chosen, when a secret has a new name, and when the window has the
 * focus again and the file changed.
 */
import i18n from 'i18next';
import { docFile } from '@shared/tools/bitsmixer/client/desktop';
import { showSnack } from '@shared/ui/snack';
import { base64ToBytes } from '@shared/utils/base64';
import { DotenvError, parseDotenv } from '@shared/utils/dotenv';
import {
  setSecretsReader,
  takeSecretsFile,
  useSecrets,
  type SecretsFile,
  type SecretsFileProblem,
} from '@/bitsmixer/stores/secrets';

interface SecretsHost {
  bmChooseSecretsFile?(doc: string, docPath: string): Promise<{ success: boolean; error?: string }>;
}

/** The document shown. Another object, too, once another file is chosen for it, or none */
interface Reader {
  doc: string;
  /** The document's file as the host has the choice by; "" while it has none */
  docPath: string;
  /** What the file was when it was read; undefined has it read whatever it is */
  stamp?: string;
  isWanted: boolean;
  isReading: boolean;
}

let reader: Reader | null = null;

const ask = ({ doc, docPath }: Reader, op: string, known?: string) =>
  docFile(globalThis, { op, doc, docPath, ...(known !== undefined && { known }) });

function readerFor(doc: string, docPath: string): Reader {
  reader = { doc, docPath, isWanted: false, isReading: false };
  return reader;
}

/** One reading at a time: a share that is gone holds each for long. What is asked meanwhile is next */
async function read(of: Reader): Promise<void> {
  of.isWanted = true;
  if (of.isReading) return;
  of.isReading = true;
  try {
    while (of.isWanted && reader === of) {
      of.isWanted = false;
      // The host answers what is wrong with the file; without an answer, what is known stays
      const reply = await ask(of, 'secretsRead', of.stamp).catch(() => null);
      if (reply && reader === of && !of.isWanted) take(of, reply);
    }
  } finally {
    of.isReading = false;
  }
}

function fileOf({ name, path }: Record<string, unknown>): SecretsFile | null {
  return typeof name === 'string' && typeof path === 'string' ? { name, path } : null;
}

function take(of: Reader, reply: Record<string, unknown>): void {
  if (reply.state === 'same') return;
  of.stamp = undefined;
  const file = fileOf(reply);
  if (!file) return takeSecretsFile(null);
  if (reply.state !== 'ready')
    return takeSecretsFile({ ...file, problem: reply.state as SecretsFileProblem });
  of.stamp = String(reply.stamp);
  try {
    const found = parseDotenv(base64ToBytes(String(reply.data)) ?? new Uint8Array());
    const unread = found.refused.find(({ name }) => name === undefined);
    takeSecretsFile({ ...file, ...(unread && { unreadLine: unread.line }) }, found);
  } catch (error) {
    if (!(error instanceof DotenvError)) throw error;
    takeSecretsFile({ ...file, problem: error.reason });
  }
}

/** A name that the file wasn't read for: it's read, though it's as it was */
setSecretsReader(() => {
  if (!reader) return;
  reader.stamp = undefined;
  void read(reader);
});

/** Its name first, which is there at once, and then what is in it */
async function start(of: Reader): Promise<void> {
  const file = fileOf(await ask(of, 'secretsFile'));
  if (reader !== of) return;
  takeSecretsFile(file);
  if (file) await read(of);
}

/** Another document is shown; `hasSecrets`: one without any has no file */
export function openSecretsFile(doc: string, docPath: string, hasSecrets: boolean): void {
  const of = readerFor(doc, docPath);
  if (hasSecrets)
    // Without the reason, which can have the path
    start(of).catch(() => console.warn('bitsmixer: the .env file of the document'));
}

/** Save As: the choice went along to the document's new file */
export function moveSecretsFile(docPath: string): void {
  if (reader) reader.docPath = docPath;
}

/** The window has the focus again: a file that changed is read */
export async function checkSecretsFile(): Promise<void> {
  if (reader && useSecrets.getState().file) await read(reader);
}

const failed = () =>
  void showSnack(i18n.t('tools.bitsmixer.nodes.secret.env.failed'), { variant: 'error' });

export async function chooseSecretsFile(): Promise<void> {
  if (!reader) return;
  const { doc, docPath } = reader;
  const host = globalThis as SecretsHost;
  try {
    const chosen = await host.bmChooseSecretsFile?.(doc, docPath);
    if (chosen?.success) await start(readerFor(doc, docPath));
    else if (chosen?.error !== 'user-cancelled') failed();
  } catch {
    failed();
  }
}

export async function leaveSecretsFile(): Promise<void> {
  if (!reader) return;
  try {
    await ask(reader, 'secretsForget');
    readerFor(reader.doc, reader.docPath);
    takeSecretsFile(null);
  } catch {
    failed();
  }
}
