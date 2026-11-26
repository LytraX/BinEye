/**
 * BitsMixer's links in the extension host (VSCODE.md, "Links"; bitsmixer-sources.md 7): section
 * 7's rules (`@shared/tools/bitsmixer/links/rules`, the desktop's Links.cpp ported), the approvals in the
 * extension's global storage, and the files they let through, opened for the page.
 *
 * - **Approvals** (`<globalStorage>/bitsmixer/approvals.json`, `{ "<owner>": [<path>, ...] }`):
 *   the owner is the document's id and the real path of its file (an untitled document's: its
 *   URI), as on the desktop since task 112 fix 1. An Open never copies them; Save As does.
 * - **A link the user makes** comes from this extension's open dialog (`picked`), and is approved
 *   as it's made, its real path too.
 * - **Network paths** always ask, and are allowed for the session only.
 * - **Restricted Mode** (`trusted` false): every link waits, and nothing is touched.
 */
import { execFile } from 'node:child_process';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  Approvals,
  classify,
  normcase,
  ownerKey,
  resolveLink,
  type LinkPlatform,
  type LinkRefInput,
} from '@shared/tools/bitsmixer/links/rules';
import { BmHostError } from './channel';
import { openFailure, OpenFiles } from './files';

export const platform: LinkPlatform = process.platform === 'win32' ? 'windows' : 'posix';

/** The mapped network drives' letters (Windows), asked of the mount table at most once a minute */
let drives: { at: number; letters: Set<string> } | null = null;

function networkDrives(): Promise<Set<string>> {
  if (platform !== 'windows') return Promise.resolve(new Set());
  if (drives && Date.now() - drives.at < 60_000) return Promise.resolve(drives.letters);
  // DriveInfo's DriveType is GetDriveType's: the local mount table, no share is touched
  const script =
    "[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Network' } | ForEach-Object { $_.Name.Substring(0,1) }";
  return new Promise(resolve => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 10_000, windowsHide: true },
      (error, stdout) => {
        const letters = new Set(
          error
            ? []
            : stdout
                .split(/\r?\n/)
                .map(s => s.trim().toUpperCase())
                .filter(Boolean)
        );
        drives = { at: Date.now(), letters };
        resolve(letters);
      }
    );
  });
}

/**
 * VS Code refuses a UNC host its setting `security.allowedUNCHosts` doesn't list: Node's fs throws
 * at once, before anything reaches the network
 */
export class UncHostRefused extends Error {}

function uncRefusal(e: unknown): boolean {
  const code = (e as NodeJS.ErrnoException)?.code;
  return code === 'ERR_UNC_HOST_NOT_ALLOWED' || /UNC host .* not allowed/i.test(String(e));
}

/** The real path (GetFinalPathNameByHandle on Windows, realpath(3) elsewhere); null when absent */
function realPath(p: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    try {
      fs.realpath.native(p, (e, r) =>
        e && uncRefusal(e) ? reject(new UncHostRefused(e.message)) : resolve(e ? null : r)
      );
    } catch (e) {
      if (uncRefusal(e)) reject(new UncHostRefused((e as Error).message));
      else resolve(null);
    }
  });
}

export class LinksHost {
  private readonly file: string;
  /** Paths this extension's open dialog returned (normcase): the user chose them */
  private readonly picked = new Set<string>();
  private readonly networkAllowed = new Set<string>();

  constructor(storageDir: string) {
    this.file = path.join(storageDir, 'bitsmixer', 'approvals.json');
  }

  private async load(): Promise<Approvals> {
    try {
      return new Approvals(JSON.parse(await fs.promises.readFile(this.file, 'utf8')));
    } catch {
      return new Approvals();
    }
  }

  private async save(a: Approvals): Promise<void> {
    await fs.promises.mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fs.promises.writeFile(tmp, JSON.stringify(a, null, 2));
    await fs.promises.rename(tmp, this.file);
  }

  /** The approvals' owner: the document's id and its file's real path, or an untitled one's URI */
  async owner(docId: string, file: string | null, untitledUri: string): Promise<string> {
    if (!file) return ownerKey(docId, untitledUri, platform);
    return ownerKey(docId, (await realPath(file)) ?? file, platform);
  }

  /** A path the open dialog gave the user */
  notePicked(p: string): void {
    this.picked.add(normcase(p, platform));
  }

  async resolve(
    owner: string,
    docPath: string,
    ref: LinkRefInput,
    trusted: boolean,
    files: OpenFiles
  ): Promise<Record<string, unknown>> {
    const letters = await networkDrives();
    let r;
    try {
      r = await resolveLink(
        ref,
        docPath,
        {
          platform,
          owner,
          approvals: await this.load(),
          networkAllowed: this.networkAllowed,
          trusted,
          remoteDrive: l => letters.has(l),
        },
        {
          realPath,
          open: async real => {
            try {
              return { ok: true, file: await files.open(real) };
            } catch (e) {
              const code = e instanceof BmHostError ? e.code : openFailure(e);
              return {
                ok: false,
                why:
                  code === 'notRegular'
                    ? 'notRegular'
                    : (code as 'locked' | 'denied' | 'missing' | 'virus'),
                reason: e instanceof Error ? e.message : String(e),
              };
            }
          },
        }
      );
    } catch (e) {
      if (!(e instanceof UncHostRefused)) throw e;
      // VS Code's own guard, on top of section 7's (the user allowed the link)
      return { state: 'blocked', why: 'uncHost', path: ref.path.absolute ?? '', reason: e.message };
    }
    if (r.state === 'ready') {
      const { file, ...rest } = r;
      return { ...rest, token: file.token, size: file.size, mtime: file.mtime };
    }
    return { ...r };
  }

  /** Allow: a link may be read, for this document (a network path: this session only) */
  async allow(owner: string, p: string, real: string | undefined, trusted: boolean): Promise<void> {
    if (!trusted) throw new BmHostError('restricted', 'Restricted Mode reads no link');
    const letters = await networkDrives();
    const c = classify(p, platform, l => letters.has(l));
    if (c.kind === 'refused')
      throw new BmHostError('refused', `this path is never read: ${c.reason}`);
    if (c.kind === 'network') {
      this.networkAllowed.add(normcase(c.path, platform));
      return;
    }
    const a = await this.load();
    a.add(owner, [normcase(c.path, platform), ...(real ? [normcase(real, platform)] : [])]);
    await this.save(a);
  }

  /** A link the user just made from the open dialog: approved as made, its real path too */
  async linkCreated(owner: string, p: string): Promise<void> {
    if (!this.picked.has(normcase(p, platform))) {
      throw new BmHostError('not-approved', 'a link is made from a file the user chose');
    }
    const letters = await networkDrives();
    const c = classify(p, platform, l => letters.has(l));
    if (c.kind === 'refused')
      throw new BmHostError('refused', `this path is never read: ${c.reason}`);
    if (c.kind === 'network') {
      this.networkAllowed.add(normcase(c.path, platform));
      return;
    }
    const real = await realPath(c.path);
    const a = await this.load();
    a.add(owner, [normcase(c.path, platform), ...(real ? [normcase(real, platform)] : [])]);
    await this.save(a);
  }

  /** A focus check (3.1 (b)): an approved link's size and time, never a path not approved */
  async stat(owner: string, p: string, trusted: boolean): Promise<Record<string, unknown>> {
    if (!trusted) throw new BmHostError('restricted', 'Restricted Mode reads no link');
    const letters = await networkDrives();
    const c = classify(p, platform, l => letters.has(l));
    const key = normcase(c.path, platform);
    const allowed =
      c.kind === 'network'
        ? this.networkAllowed.has(key)
        : c.kind === 'local' && (await this.load()).has(owner, key);
    if (!allowed) throw new BmHostError('not-approved', 'not an approved link');
    try {
      const st = await fs.promises.stat(c.path);
      return {
        exists: st.isFile(),
        size: st.size,
        mtime: new Date(Math.floor(st.mtimeMs)).toISOString(),
      };
    } catch (e) {
      return { exists: false, error: (e as Error).message };
    }
  }

  /**
   * Show in folder (task 114 fix 1): whether the extension knows the path: a file its open dialog
   * gave or a save went to (this session), an allowed network link (this session), or a link this
   * document's approvals hold. Nothing else is shown.
   */
  async known(owner: string, p: string): Promise<boolean> {
    const letters = await networkDrives();
    const c = classify(p, platform, l => letters.has(l));
    if (c.kind === 'refused') return false;
    const key = normcase(c.path, platform);
    if (this.picked.has(normcase(p, platform)) || this.picked.has(key)) return true;
    if (c.kind === 'network') return this.networkAllowed.has(key);
    return (await this.load()).has(owner, key);
  }

  /** The user's own Save As: the document's approvals follow it to the new file */
  async copy(fromOwner: string, toOwner: string): Promise<void> {
    const a = await this.load();
    a.copy(fromOwner, toOwner);
    await this.save(a);
  }
}
