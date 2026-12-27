/**
 * Linked sources' rules for a host that runs TypeScript: VS Code's extension host
 * (bitsmixer-sources.md 2.2, 7; DOCUMENT.md "Security"; VSCODE.md "Links"). A port of the
 * desktop's `src-bin/bitsmixer/Links.cpp` and of its `resolve` in `EngineHost.cpp`, with tests
 * (`rules.test.ts`) that mirror `bm-links-tests`: one set of rules, written twice, checked
 * against the same cases. A change to one is a change to both.
 *
 * Pure: nothing here touches a disk. `resolveLink` asks its `io` for what it needs, and only for a
 * candidate the rules let through, so a test can prove nothing is read before approval.
 *
 * - Paths are checked lexically before anything touches them (7.2): device names, `\\.\` and
 *   `\\?\` paths (but `\\?\C:\` and `\\?\UNC\`), alternate data streams, `/proc`, `/sys` and
 *   `/dev` are refused; UNC paths and mapped network drives are network paths, which always ask
 *   (Windows sends the user's NTLM credentials on a mere open), allowed for the session only.
 * - Approvals belong to an owner: the document's id and the real path of its file, never the id
 *   alone. A link the user makes is approved as made.
 * - After approval the real path counts: a link whose real path differs (a symlink, a junction)
 *   and isn't approved asks again, naming it.
 */

export type LinkPlatform = 'windows' | 'posix';

export type PathKind = 'local' | 'network' | 'refused';

export interface Classified {
  kind: PathKind;
  /** Normalised (`\\?\C:\` stripped, the platform's separators, `.` and `..` resolved) */
  path: string;
  /** For `refused`: device, stream, globalroot, notAbsolute, system */
  reason?: string;
}

const DEVICE_NAMES = new Set(['CON', 'PRN', 'AUX', 'NUL', 'CONIN$', 'CONOUT$']);

/** A Windows device name as a path component: CON, NUL, COM1, ... with or without an extension */
function deviceName(component: string): boolean {
  let base = component.split('.')[0];
  base = base.replace(/[ .]+$/, '').toUpperCase();
  if (DEVICE_NAMES.has(base)) return true;
  return base.length === 4 && /^(COM|LPT)[0-9]$/.test(base);
}

/** `.` and `..` resolved, empty parts dropped, under a root that `..` never leaves */
function normalizeParts(root: string, rest: string, sep: string): string {
  const out: string[] = [];
  for (const part of rest.split(sep)) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return root + out.join(sep);
}

/**
 * Lexical only: nothing on disk is touched. `remoteDrive` says whether a drive letter is a mapped
 * network drive (the local mount table's answer, which touches no share).
 */
export function classify(
  input: string,
  platform: LinkPlatform,
  remoteDrive: (letter: string) => boolean = () => false
): Classified {
  if (platform === 'windows') {
    let s = input.replace(/\//g, '\\');
    if (s.startsWith('\\\\?\\')) {
      const rest = s.slice(4);
      if (rest.toUpperCase().startsWith('UNC\\')) s = `\\\\${rest.slice(4)}`;
      else if (/^[A-Za-z]:\\/.test(rest)) s = rest;
      else {
        return {
          kind: 'refused',
          path: '',
          reason: rest.toUpperCase().startsWith('GLOBALROOT') ? 'globalroot' : 'device',
        };
      }
    }
    if (s.startsWith('\\\\.\\') || s.startsWith('\\??\\')) {
      return { kind: 'refused', path: '', reason: 'device' };
    }
    const unc = s.startsWith('\\\\');
    const drive = /^[A-Za-z]:\\/.test(s);
    if (!unc && !drive) return { kind: 'refused', path: '', reason: 'notAbsolute' };
    // An alternate data stream: a colon past the drive's
    if (s.indexOf(':', drive ? 2 : 0) >= 0) return { kind: 'refused', path: '', reason: 'stream' };
    let path: string;
    if (drive) {
      path = normalizeParts(s.slice(0, 3), s.slice(3), '\\');
    } else {
      // \\server\share\rest: the server and the share are the root
      const parts = s.slice(2).split('\\');
      const root = `\\\\${parts.slice(0, 2).join('\\')}`;
      const rest = parts.slice(2).join('\\');
      path = rest ? normalizeParts(`${root}\\`, rest, '\\') : root;
    }
    const components = path.slice(drive ? 3 : 2).split('\\');
    if (components.some(c => c !== '' && deviceName(c))) {
      return { kind: 'refused', path: '', reason: 'device' };
    }
    if (unc) return { kind: 'network', path };
    return { kind: remoteDrive(path[0].toUpperCase()) ? 'network' : 'local', path };
  }
  if (!input.startsWith('/')) return { kind: 'refused', path: '', reason: 'notAbsolute' };
  const path = normalizeParts('/', input.slice(1), '/');
  for (const sys of ['/proc/', '/sys/', '/dev/']) {
    if (`${path}/`.startsWith(sys)) return { kind: 'refused', path: '', reason: 'system' };
  }
  // Network mounts (NFS, SMB) aren't told apart here: they look like local folders
  return { kind: 'local', path };
}

/** The same file's name compared: lower case and backslashes on Windows, as it is elsewhere */
export function normcase(p: string, platform: LinkPlatform): string {
  return platform === 'windows' ? p.toLowerCase().replace(/\//g, '\\') : p;
}

/** Whether `child` lies inside the folder `dir` (both real, normalised) */
export function inside(dir: string, child: string, platform: LinkPlatform): boolean {
  const sep = platform === 'windows' ? '\\' : '/';
  let d = normcase(dir, platform);
  const c = normcase(child, platform);
  if (d && !d.endsWith(sep)) d += sep;
  return c.length > d.length && c.startsWith(d);
}

/** The parent folder of a path */
export function parentOf(p: string, platform: LinkPlatform): string {
  const sep = platform === 'windows' ? /[\\/]/ : /\//;
  const parts = p.split(sep);
  parts.pop();
  const joined = parts.join(platform === 'windows' ? '\\' : '/');
  if (platform === 'windows' && /^[A-Za-z]:$/.test(joined)) return `${joined}\\`;
  return joined || (platform === 'posix' ? '/' : joined);
}

/** A relative path ('/' separators) joined to a folder, `.` and `..` resolved */
export function join(dir: string, relative: string, platform: LinkPlatform): string {
  if (platform === 'windows') {
    const d = dir.replace(/\//g, '\\');
    const r = relative.replace(/\//g, '\\');
    if (/^[A-Za-z]:\\/.test(d)) return normalizeParts(d.slice(0, 3), `${d.slice(3)}\\${r}`, '\\');
    if (d.startsWith('\\\\')) {
      const parts = d.slice(2).split('\\');
      const root = `\\\\${parts.slice(0, 2).join('\\')}\\`;
      return normalizeParts(root, `${parts.slice(2).join('\\')}\\${r}`, '\\');
    }
    return `${d}\\${r}`;
  }
  return normalizeParts('/', `${dir.replace(/^\/+/, '')}/${relative}`, '/');
}

// ---- approvals ---------------------------------------------------------------------------------

/**
 * An approval's owner: the document's id and its file's path (real, as the caller found it),
 * `"<doc id> <normcase path>"`. A document id has no spaces, so the first space splits it.
 */
export function ownerKey(docId: string, docFile: string, platform: LinkPlatform): string {
  return `${docId} ${normcase(docFile, platform)}`;
}

/**
 * Whether a key read from the approvals file is an owner (entries keyed by the id alone, an older
 * build's, have no file and are ignored)
 */
export function isOwnerKey(key: string): boolean {
  const sp = key.indexOf(' ');
  return sp > 0 && sp + 1 < key.length;
}

/** The approvals, as the JSON file holds them: `{ "<owner>": ["<normcase path>", ...] }` */
export class Approvals {
  private readonly byOwner = new Map<string, Set<string>>();

  /** From the file's parsed JSON; anything else (a broken file, id-only keys) is left out */
  constructor(json?: unknown) {
    if (typeof json !== 'object' || json === null || Array.isArray(json)) return;
    for (const [owner, list] of Object.entries(json)) {
      if (!Array.isArray(list) || !isOwnerKey(owner)) continue;
      const set = new Set<string>();
      for (const v of list) if (typeof v === 'string') set.add(v);
      this.byOwner.set(owner, set);
    }
  }

  has(owner: string, key: string): boolean {
    return this.byOwner.get(owner)?.has(key) ?? false;
  }

  add(owner: string, keys: string[]): void {
    let set = this.byOwner.get(owner);
    if (!set) this.byOwner.set(owner, (set = new Set()));
    for (const k of keys) set.add(k);
  }

  /** The user's own Save As: the document's approvals under its new file too */
  copy(fromOwner: string, toOwner: string): void {
    const from = this.byOwner.get(fromOwner);
    if (!from || fromOwner === toOwner) return;
    this.add(toOwner, [...from]);
  }

  toJSON(): Record<string, string[]> {
    const o: Record<string, string[]> = {};
    for (const [owner, set] of [...this.byOwner].sort(([a], [b]) => (a < b ? -1 : 1))) {
      o[owner] = [...set].sort();
    }
    return o;
  }
}

// ---- resolving a link --------------------------------------------------------------------------

export interface LinkRefInput {
  name: string;
  path: { relative?: string; absolute?: string; platform?: string };
}

export interface Candidate {
  path: string;
  tag: 'relative' | 'absolute' | 'name';
}

/**
 * The order of 2.2: the relative path (the sheet moved with its folder), the absolute path (only
 * of this platform), then a file of the same name in the sheet's folder
 */
export function candidates(
  ref: LinkRefInput,
  docPath: string,
  platform: LinkPlatform
): { list: Candidate[]; samePlatform: boolean } {
  const p = ref.path ?? {};
  const samePlatform = !p.platform || p.platform === platform;
  const dir = docPath ? parentOf(docPath, platform) : '';
  const list: Candidate[] = [];
  if (p.relative && dir) list.push({ path: join(dir, p.relative, platform), tag: 'relative' });
  if (p.absolute && samePlatform) list.push({ path: p.absolute, tag: 'absolute' });
  if (ref.name && dir && !/[\\/]/.test(ref.name)) {
    list.push({ path: join(dir, ref.name, platform), tag: 'name' });
  }
  return { list, samePlatform };
}

/** An open that failed, in the desktop's words */
export type OpenFailure = 'locked' | 'denied' | 'virus' | 'notRegular' | 'missing';

/** What resolving needs from the host; only called for candidates the rules let through */
export interface LinkIo<T> {
  /** The real path (symlinks, junctions); null when it isn't there */
  realPath(path: string): Promise<string | null>;
  /** Opens the real path read-only, a regular file only */
  open(
    real: string
  ): Promise<{ ok: true; file: T } | { ok: false; why: OpenFailure; reason: string }>;
}

export type Resolved<T> =
  | {
      state: 'ready';
      file: T;
      path: string;
      real: string;
      via: Candidate['tag'];
      network: boolean;
    }
  | { state: 'awaiting-approval'; path: string; network: boolean; real?: string; restricted?: true }
  | { state: 'unsupported-here'; why: string; path?: string }
  | { state: 'blocked'; why: OpenFailure; path: string; reason: string }
  | { state: 'missing'; tried: string[] };

export interface ResolveContext {
  platform: LinkPlatform;
  /** The approvals' owner (ownerKey of the document's id and file) */
  owner: string;
  approvals: Approvals;
  /** Network paths allowed this session (normcase), never kept: `allow` says which */
  networkAllowed: Set<string>;
  /** False in a VS Code Restricted Mode window: every link waits, whatever the approvals say */
  trusted: boolean;
  remoteDrive?: (letter: string) => boolean;
}

/** Whether a path may be read: a network one was allowed this session, any other is approved */
export function isAllowed(path: string, ctx: Omit<ResolveContext, 'trusted'>): boolean {
  const key = normcase(path, ctx.platform);
  return classify(path, ctx.platform, ctx.remoteDrive).kind === 'network'
    ? ctx.networkAllowed.has(key)
    : ctx.approvals.has(ctx.owner, key);
}

/** The paths of one file the user allowed: true when an approval was added, which is to be kept */
export function allow(paths: string[], ctx: Omit<ResolveContext, 'trusted'>): boolean {
  const kept: string[] = [];
  for (const path of paths) {
    const key = normcase(path, ctx.platform);
    if (classify(path, ctx.platform, ctx.remoteDrive).kind === 'network')
      ctx.networkAllowed.add(key);
    else kept.push(key);
  }
  if (kept.length) ctx.approvals.add(ctx.owner, kept);
  return kept.length > 0;
}

/**
 * A link's state (EngineHost.cpp's `resolve`): nothing is read, not even stat'ed, for a candidate
 * that isn't approved; a refused path is never offered through the same-name fallback.
 */
export async function resolveLink<T>(
  ref: LinkRefInput,
  docPath: string,
  ctx: ResolveContext,
  io: LinkIo<T>
): Promise<Resolved<T>> {
  const { list, samePlatform } = candidates(ref, docPath, ctx.platform);
  const key = (p: string) => normcase(p, ctx.platform);
  let firstAsk = '';
  let askReal = '';
  let askNetwork = false;
  let refusedReason = '';
  const tried: string[] = [];
  for (const cand of list) {
    const c = classify(cand.path, ctx.platform, ctx.remoteDrive);
    if (c.kind === 'refused') {
      if (cand.tag !== 'name') {
        return { state: 'unsupported-here', why: c.reason ?? 'device', path: cand.path };
      }
      if (!refusedReason) refusedReason = c.reason ?? 'device';
      continue;
    }
    if (!ctx.trusted) {
      // Restricted Mode (VSCODE.md, "Trust"): every link waits, and nothing is touched
      if (cand.tag === 'name') continue;
      return {
        state: 'awaiting-approval',
        path: c.path,
        network: c.kind === 'network',
        restricted: true,
      };
    }
    const isNetwork = (path: string) =>
      classify(path, ctx.platform, ctx.remoteDrive).kind === 'network';
    if (!isAllowed(c.path, ctx)) {
      // The same-name fallback is a convenience: tried only when approved, never asked about
      if (cand.tag === 'name') continue;
      if (!firstAsk) {
        firstAsk = c.path;
        askNetwork = c.kind === 'network';
      }
      continue;
    }
    tried.push(c.path);
    const real = await io.realPath(c.path);
    if (real === null) continue; // not there: the next candidate
    const realOk = key(real) === key(c.path) || isAllowed(real, ctx);
    if (!realOk) {
      // A link that points elsewhere (a symlink, a junction): asked again, naming it
      if (!firstAsk) {
        firstAsk = c.path;
        askReal = real;
        askNetwork = c.kind === 'network' || isNetwork(real);
      }
      continue;
    }
    const opened = await io.open(real);
    if (!opened.ok) {
      if (opened.why === 'missing') continue;
      if (opened.why === 'notRegular')
        return { state: 'unsupported-here', why: 'notRegular', path: c.path };
      return { state: 'blocked', why: opened.why, path: c.path, reason: opened.reason };
    }
    return {
      state: 'ready',
      file: opened.file,
      path: c.path,
      real,
      via: cand.tag,
      network: c.kind === 'network',
    };
  }
  if (firstAsk) {
    return {
      state: 'awaiting-approval',
      path: firstAsk,
      network: askNetwork,
      ...(askReal ? { real: askReal } : {}),
    };
  }
  if (refusedReason && tried.length === 0) return { state: 'unsupported-here', why: refusedReason };
  if (list.length === 0)
    return { state: 'unsupported-here', why: samePlatform ? 'noPath' : 'otherPlatform' };
  return { state: 'missing', tried };
}
