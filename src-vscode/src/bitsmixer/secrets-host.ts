/**
 * The secrets of BitsMixer's documents in VS Code (VSCODE.md, "Secrets"): those kept on this
 * device, in VS Code's own store, and each document's `.env` file. Nothing of either is read or
 * given in Restricted Mode. No value is logged, nor an error that could have one in it.
 */
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import {
  isRefused,
  type DeviceSecret,
  type DeviceSecretsList,
} from '@shared/tools/bitsmixer/device-secrets';
import { isBmDocId, type BmRequest } from '@shared/tools/bitsmixer/vscode/protocol';
import { bmLog } from './bm-log';
import { BmHostError } from './channel';
import { DeviceSecrets, type AllowedSecrets } from './device-secrets';
import { SecretChoices } from './secret-choices';
import { readSecretsFile } from './secrets-file';

const KEPT_NOTE = 'bitsmixer.secretsKept';
/** What one change writes to the store comes as several events */
const SETTLE_MS = 100;

const OF_NO_DOCUMENT: AllowedSecrets = {
  ids: () => Promise.resolve([]),
  allow: () => Promise.reject(new Error('no document')),
};

type SecretsRequest = Extract<
  BmRequest,
  { op: 'deviceSecrets' | 'secretsFile' | 'secretsRead' | 'secretsForget' | 'secretsChoose' }
>;

export class SecretsHost {
  private readonly choices: SecretChoices;
  private readonly device: DeviceSecrets;
  private settling: NodeJS.Timeout | undefined;

  /** `changed`: what is kept on this device is another now, by this window or another one */
  constructor(
    context: vscode.ExtensionContext,
    private readonly changed: () => void
  ) {
    this.choices = new SecretChoices(context.globalStorageUri.fsPath);
    const note = {
      get: () => context.globalState.get(KEPT_NOTE) === true,
      set: () => context.globalState.update(KEPT_NOTE, true),
    };
    this.device = new DeviceSecrets(context.secrets, note, op =>
      bmLog().warn(`the secrets on this device: ${op} failed`)
    );
    context.subscriptions.push(
      context.secrets.onDidChange(() => this.settleSoon()),
      { dispose: () => clearTimeout(this.settling) }
    );
  }

  private settleSoon(): void {
    clearTimeout(this.settling);
    this.settling = setTimeout(() => {
      this.device
        .settle()
        .catch(() => bmLog().warn('the secrets on this device could not be read'))
        .finally(this.changed);
    }, SETTLE_MS);
  }

  /** `owner`: whose choices, by the document's id; `folder`: where its file is */
  async answer(
    request: SecretsRequest,
    owner: (docId: string) => Promise<string>,
    folder: string | null
  ): Promise<Record<string, unknown>> {
    if (!vscode.workspace.isTrusted) throw new BmHostError('restricted', 'Restricted Mode');
    if (request.op === 'deviceSecrets') {
      const { doc } = request.call;
      const of = isBmDocId(doc) ? this.allowedFor(await owner(doc)) : OF_NO_DOCUMENT;
      return { reply: await this.device.answer(request.call, of) };
    }
    const mine = await owner(request.doc);
    switch (request.op) {
      case 'secretsChoose':
        return this.choose(mine, folder);
      case 'secretsForget':
        await this.choices.setFile(mine, null);
        return {};
      default: {
        const file = await this.choices.file(mine);
        if (file === null) return {};
        if (request.op === 'secretsRead') return readSecretsFile(file, request.known);
        return { path: file, name: path.basename(file) };
      }
    }
  }

  private allowedFor(owner: string): AllowedSecrets {
    return {
      ids: () => this.choices.secrets(owner),
      allow: (id, isAllowed) => this.choices.allow(owner, id, isAllowed),
    };
  }

  private async choose(owner: string, folder: string | null): Promise<Record<string, unknown>> {
    const start = folder ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? os.homedir();
    const picked = await vscode.window.showOpenDialog({ defaultUri: vscode.Uri.file(start) });
    if (!picked?.length) return { cancelled: true };
    if (picked[0].scheme !== 'file') throw new BmHostError('unsupported', 'only local files');
    await this.choices.setFile(owner, picked[0].fsPath);
    return {};
  }

  /** Save As: the document's own choices go along to its new file */
  async copy(from: string, to: string): Promise<void> {
    await this.choices
      .copy(from, to)
      .catch(() => bmLog().error('the choices of secrets did not follow the sheet'));
  }

  /**
   * An open: what the document has no use for any more goes. `names`: its Secrets' names. The names
   * of those it may use are VS Code's to say, which can take as long as a keyring's question, so no
   * open waits for this
   */
  async prune(owner: string, names: readonly string[]): Promise<void> {
    try {
      if (!names.length) return await this.choices.forget(owner);
      const allowed = await this.choices.secrets(owner);
      if (!allowed.length) return;
      const { secrets } = await this.device.list();
      const useless = secrets.filter(
        ({ id, name }) => allowed.includes(id) && !names.includes(name)
      );
      if (useless.length)
        await this.choices.prune(owner, id => useless.some(secret => secret.id === id));
    } catch {
      bmLog().warn('the choices of secrets could not be pruned');
    }
  }

  // ---- BinEye: Secrets on This Device ------------------------------------------------------------

  /** The names alone: a value is typed on a sheet, and shown nowhere */
  async showList(): Promise<void> {
    const list = (await this.device.answer({ op: 'list' }, OF_NO_DOCUMENT)) as DeviceSecretsList;
    if (isRefused(list)) return sayFailed();
    if (!list.secrets.length) {
      void vscode.window.showInformationMessage(
        list.system.available
          ? 'No secrets are kept on this device yet.'
          : 'VS Code can’t keep secrets on this computer: it has no keyring.'
      );
      return;
    }
    const picked = await vscode.window.showQuickPick(
      list.secrets.map(secret => ({ label: secret.name, description: changedOn(secret), secret })),
      { title: 'Secrets on This Device', placeHolder: 'Choose one to delete it' }
    );
    if (picked) await this.offer(picked.secret);
  }

  private async offer({ id, name }: DeviceSecret): Promise<void> {
    const remove = { label: '$(trash) Delete…' };
    if ((await vscode.window.showQuickPick([remove], { title: name })) !== remove) return;
    const confirm = 'Delete';
    const answer = await vscode.window.showWarningMessage(
      `Delete ${name} from this device?`,
      { modal: true, detail: 'Documents that use it won’t have a value.' },
      confirm
    );
    if (answer !== confirm) return;
    const reply = await this.device.answer({ op: 'delete', id }, OF_NO_DOCUMENT);
    // Another window can have deleted it while the question was open
    if (isRefused(reply) && reply.error !== 'notThere') sayFailed();
  }
}

const changedOn = ({ changed }: DeviceSecret) =>
  `changed on ${new Date(changed).toLocaleDateString(vscode.env.language, { dateStyle: 'medium' })}`;

const sayFailed = () =>
  void vscode.window.showErrorMessage('The secrets on this device can’t be used right now.');
