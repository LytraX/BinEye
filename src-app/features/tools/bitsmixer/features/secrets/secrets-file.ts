/**
 * The `.env` file that a document's secrets are read from (DOCUMENT.md, "Security"). Each host
 * keeps which one it is in its own way (secrets-file-hosts.ts); what is read goes into the secrets'
 * store, which keeps the names in use. It's read when the document opens, when it's chosen, when a
 * secret has a new name, and when the window has the focus again and the file changed.
 */
import i18n from 'i18next';
import { showSnack } from '@shared/ui/snack';
import { DotenvError, parseDotenv } from '@shared/utils/dotenv';
import { setSecretsReader, takeSecretsFile, useSecrets } from '@/bitsmixer/stores/secrets';
import type { SecretsFileHost, SecretsFileRead } from './secrets-file-hosts';

/** The document shown. Another object, too, once another file is chosen for it, or none */
interface Reader {
  host: SecretsFileHost;
  /** What the file was when it was read; undefined has it read whatever it is */
  stamp?: string;
  isWanted: boolean;
  isReading: boolean;
}

let reader: Reader | null = null;

function readerFor(host: SecretsFileHost): Reader {
  reader = { host, isWanted: false, isReading: false };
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
      const found = await of.host.read(of.stamp).catch(() => undefined);
      if (found !== undefined && reader === of && !of.isWanted) take(of, found);
    }
  } finally {
    of.isReading = false;
  }
}

function take(of: Reader, found: SecretsFileRead | null): void {
  if (found?.state === 'same') return;
  of.stamp = undefined;
  if (!found) return takeSecretsFile(null);
  const { name, path, isOnlyHeld } = found;
  const file = { name, ...(path && { path }), ...(isOnlyHeld && { isOnlyHeld }) };
  if (found.state !== 'ready') return takeSecretsFile({ ...file, problem: found.state });
  of.stamp = found.stamp;
  try {
    const read = parseDotenv(found.bytes);
    const unread = read.refused.find(({ name }) => name === undefined);
    takeSecretsFile({ ...file, ...(unread && { unreadLine: unread.line }) }, read);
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
  const file = await of.host.file();
  if (reader !== of) return;
  takeSecretsFile(file);
  if (file) await read(of);
}

/** Another document is shown; `hasSecrets`: one without any has no file */
export function openSecretsFile(host: SecretsFileHost, hasSecrets: boolean): void {
  const of = readerFor(host);
  if (hasSecrets)
    // Without the reason, which can have the path
    start(of).catch(() => console.warn('bitsmixer: the .env file of the document'));
}

/** Save As: the choice went along to the document's new file, which `host` has it by */
export function moveSecretsFile(host: SecretsFileHost): void {
  if (reader) reader.host = host;
}

/** The window has the focus again: a file that changed is read */
export async function checkSecretsFile(): Promise<void> {
  if (reader && useSecrets.getState().file) await read(reader);
}

const failed = () =>
  void showSnack(i18n.t('tools.bitsmixer.nodes.secret.env.failed'), { variant: 'error' });

export async function chooseSecretsFile(): Promise<void> {
  const of = reader;
  if (!of) return;
  try {
    const isChosen = await of.host.choose();
    // Another document can be shown by now, which the choice isn't for
    if (isChosen && reader === of) await start(readerFor(of.host));
  } catch {
    failed();
  }
}

/** By a press of the user's: the browser asks them, and then the file is read */
export async function permitSecretsFile(): Promise<void> {
  const of = reader;
  try {
    await of?.host.askPermission?.();
    if (of && reader === of) await read(of);
  } catch {
    failed();
  }
}

export async function leaveSecretsFile(): Promise<void> {
  const of = reader;
  if (!of) return;
  try {
    await of.host.forget();
    if (reader !== of) return;
    readerFor(of.host);
    takeSecretsFile(null);
  } catch {
    failed();
  }
}
