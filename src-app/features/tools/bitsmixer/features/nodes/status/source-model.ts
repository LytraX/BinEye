/**
 * A source's state as the File node shows it (bitsmixer-sources.md 3.2): its glyph, its line and
 * its actions. Pure: the view gives it the source and the host, and draws what it returns.
 *
 * - Discreet (17.1): nothing in the header while a source is ready; its mode in the node's body
 *   ("in the sheet", "linked") opens the same popover, with the switch between them.
 * - The other states show a glyph in the header: changed a dot, missing a broken link, needs
 *   permission a lock, awaiting approval a shield, unsupported a dimmed link, blocked and error a
 *   warning.
 * - VS Code's Restricted Mode (VSCODE.md, "Trust"): a link waits whatever its approval, its line
 *   says why, and Allow shows disabled.
 */
import type { SourceRuntime } from '@/bitsmixer/stores/source-store';
import { EMBED_HARD_MAX_BYTES } from '@/bitsmixer/features/document/embed-limits';

export type SourceGlyph = 'dot' | 'brokenLink' | 'lock' | 'shield' | 'dimLink' | 'warning';

export type SourceAction =
  | 'reload'
  | 'locate'
  | 'grant'
  | 'allow'
  | 'allowAll'
  | 'dontRead'
  | 'embed'
  | 'linkInstead'
  | 'saveDataAs'
  | 'removeLink'
  | 'retry'
  | 'pickAgain'
  // An embedded source's file: read it again, pick it again (the web, no handle kept),
  // link to it
  | 'update'
  | 'pickUpdate'
  | 'linkOrigin';

export interface SourceLine {
  /** The text's key under tools.bitsmixer.sources */
  key: string;
  values: Record<string, string | number>;
}

export interface SourceView {
  glyph: SourceGlyph | null;
  alert: boolean;
  lines: SourceLine[];
  actions: SourceAction[];
  /** Actions shown but not offered now (Allow in Restricted Mode) */
  disabled?: SourceAction[];
  /** Where the file lives, for a source that is (or came from) a file */
  location?: SourceLocation | null;
}

/**
 * Where a source's file lives: a link's path, or the file an embedded source or
 * an Input's value was loaded from (its `origin`). The popover shows the path (selectable), the
 * size and when it was loaded, with Copy path and Show in folder.
 */
export interface SourceLocation {
  name: string;
  /** The full path; null when the host gave none (the web) or the sheet doesn't say */
  path: string | null;
  size: number | null;
  /** When it was loaded (ISO), when the sheet says */
  loadedAt: string | null;
  /** A link: the file is read where it is, not copied */
  linked: boolean;
  /** Picked in the browser: its folder isn't known to the page */
  browser: boolean;
  /** Show in folder: the host can open its file manager there (the desktop, VS Code) */
  canReveal: boolean;
}

export interface SourceFacts {
  /** VS Code links by path, as the desktop does, through its extension's dialogs */
  host: 'desktop' | 'web' | 'vscode';
  /** Sources awaiting approval in the sheet (Allow all shows when there's more than one) */
  awaiting: number;
  /** A size in words */
  size: (n: number) => string;
  /** A time in words, from an ISO string */
  time?: (iso: string) => string;
  /** The web: the browser kept the picked file's handle (Chromium), so it can be read again */
  kept?: boolean;
}

function nameOf(s: SourceRuntime): string {
  const r = s.ref as { name?: unknown; id: string };
  return typeof r.name === 'string' ? r.name : r.id;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v !== '' ? v : null;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/**
 * Where a source's file lives: a linked file's path; an embedded file's or an Input's loaded file
 * from its `origin` (the link it was embedded from, or the file *Load file…* copied in); null for
 * bytes that never were a file (typed)
 */
export function sourceLocation(s: SourceRuntime, host: SourceFacts['host']): SourceLocation | null {
  const ref = s.ref as {
    kind?: string;
    mode?: string;
    name?: unknown;
    size?: unknown;
    path?: { relative?: unknown; absolute?: unknown };
    fingerprint?: { size?: unknown };
    origin?: {
      name?: unknown;
      path?: { absolute?: unknown; relative?: unknown };
      size?: unknown;
      loadedAt?: unknown;
      fingerprint?: { size?: unknown };
    };
  };
  const reveal = (path: string | null) => path !== null && host !== 'web';
  if (ref.kind === 'file' && ref.mode === 'linked') {
    const path = str(s.resolvedPath) ?? str(ref.path?.absolute);
    return {
      name: str(ref.name) ?? path ?? s.ref.id,
      path,
      size: num(ref.fingerprint?.size) ?? num(s.size),
      loadedAt: null,
      linked: true,
      browser: path === null && host === 'web',
      canReveal: reveal(path),
    };
  }
  const o = ref.origin && typeof ref.origin === 'object' ? ref.origin : null;
  const name = str(o?.name) ?? str(ref.name);
  if (!name || (ref.kind !== 'file' && ref.kind !== 'data')) return null;
  const path = str(o?.path?.absolute);
  return {
    name,
    path,
    size: num(o?.size) ?? num(o?.fingerprint?.size) ?? num(ref.size) ?? num(s.size),
    loadedAt: str(o?.loadedAt),
    linked: false,
    browser: path === null && host === 'web',
    canReveal: reveal(path),
  };
}

/**
 * What an embedded (or typed) source's file allows (bitsmixer-sources.md 2.1): *Update
 * from the file* where the host can read its origin again (the desktop and VS Code by its path;
 * the web by the handle it kept, else *Pick again…*), and for a File node's data *Link to this
 * file* (the desktop and VS Code). Nothing without an origin: bytes typed or pasted into an Input
 * never were a file, and a sheet made in a browser has no path to follow on the desktop.
 */
export function originActions(s: SourceRuntime, f: SourceFacts): SourceAction[] {
  const ref = s.ref as { kind?: string; mode?: string; origin?: unknown };
  if (ref.mode === 'linked' || (ref.kind !== 'file' && ref.kind !== 'data')) return [];
  if (!ref.origin || typeof ref.origin !== 'object') return [];
  const o = sourceLocation(s, f.host);
  if (!o) return [];
  if (f.host === 'web') return [f.kept ? 'update' : 'pickUpdate'];
  if (!o.path) return [];
  return ref.kind === 'file' && ref.mode === 'embedded' ? ['update', 'linkOrigin'] : ['update'];
}

/** The popover's view of a source; null for a source that shows nothing (inline typed bytes) */
export function sourceView(s: SourceRuntime, f: SourceFacts): SourceView | null {
  const v = sourceViewOf(s, f);
  if (!v) return null;
  return { ...v, location: v.location === undefined ? sourceLocation(s, f.host) : v.location };
}

function sourceViewOf(s: SourceRuntime, f: SourceFacts): SourceView | null {
  const ref = s.ref as {
    kind?: string;
    mode?: string;
    fingerprint?: { size?: number };
    path?: { relative?: string | null; absolute?: string | null };
  };
  const name = nameOf(s);
  const size = f.size(s.size ?? 0);
  const linked = ref.kind === 'file' && ref.mode === 'linked';
  const where = s.resolvedPath ?? ref.path?.absolute ?? ref.path?.relative ?? name;
  const different: SourceLine[] =
    s.detail === 'different' ? [{ key: 'different', values: {} }] : [];
  switch (s.state) {
    case 'ready':
    case 'resolving':
      if (linked) {
        const tooLarge = (s.size ?? ref.fingerprint?.size ?? 0) > EMBED_HARD_MAX_BYTES;
        const canEmbed = s.value && 'file' in s.value;
        return {
          glyph: null,
          alert: false,
          lines: [
            { key: 'readyLinked', values: { path: where, size } },
            ...different,
            ...(tooLarge && canEmbed
              ? [{ key: 'embedLimit', values: { max: f.size(EMBED_HARD_MAX_BYTES) } }]
              : []),
          ],
          actions: canEmbed ? ['embed', 'removeLink'] : ['removeLink'],
          disabled: tooLarge && canEmbed ? ['embed'] : undefined,
        };
      }
      if (ref.mode === 'embedded') {
        return {
          glyph: null,
          alert: false,
          // An Input's value from a file is "in the sheet" as a File node's is, not "typed"
          lines: [
            {
              key:
                ref.kind === 'data' && !sourceLocation(s, f.host) ? 'readyData' : 'readyEmbedded',
              values: { size },
            },
          ],
          // The file read again first (the user's way back to it), then section 3's table
          actions: [
            ...originActions(s, f),
            ...((ref.kind === 'file' && f.host !== 'web'
              ? ['saveDataAs', 'linkInstead']
              : ['saveDataAs']) as SourceAction[]),
          ],
        };
      }
      // Typed bytes from a loaded file (an Input's, up to 4 KiB): where the file was, and the file
      // read again
      if (sourceLocation(s, f.host))
        return { glyph: null, alert: false, lines: [], actions: originActions(s, f) };
      return null;
    case 'changed': {
      const was = f.size(s.size ?? 0);
      const now = f.size(s.now?.size ?? 0);
      const at = s.now?.mtime && f.time ? f.time(s.now.mtime) : null;
      return {
        glyph: 'dot',
        alert: false,
        lines: [
          !s.now
            ? { key: 'changedRead', values: { name } }
            : at
              ? { key: 'changedAt', values: { name, time: at, was, now } }
              : { key: 'changed', values: { name, was, now } },
        ],
        actions: ['reload', 'removeLink'],
      };
    }
    case 'missing': {
      const tried = [ref.path?.relative, ref.path?.absolute].filter(Boolean).join(' or ');
      return {
        glyph: 'brokenLink',
        alert: true,
        lines: [
          tried
            ? { key: 'missing', values: { name, tried } }
            : { key: 'missingNowhere', values: { name } },
          ...(s.detail === 'resolveTimeout' ? [{ key: 'resolveTimeout', values: {} }] : []),
        ],
        actions: [f.host === 'web' ? 'pickAgain' : 'locate', 'removeLink'],
      };
    }
    case 'needs-permission':
      return {
        glyph: 'lock',
        alert: false,
        lines: [
          { key: 'needsPermission', values: { name } },
          { key: 'needsPermissionHint', values: {} },
        ],
        actions: ['grant'],
      };
    case 'awaiting-approval': {
      if (s.detail === 'restricted') {
        return {
          glyph: 'shield',
          alert: false,
          lines: [{ key: 'restricted', values: { path: where } }],
          actions: ['allow'],
          disabled: ['allow'],
        };
      }
      if (s.detail === 'dontRead') {
        return {
          glyph: 'shield',
          alert: false,
          lines: [{ key: 'dontRead', values: {} }],
          actions: ['allow'],
        };
      }
      const line: SourceLine = s.detail?.startsWith('real:')
        ? { key: 'awaitingReal', values: { real: s.detail.slice(5) } }
        : s.network
          ? { key: 'awaitingNetwork', values: { path: where } }
          : { key: 'awaiting', values: { path: where } };
      return {
        glyph: 'shield',
        alert: false,
        lines: [line],
        actions: f.awaiting > 1 ? ['allow', 'allowAll', 'dontRead'] : ['allow', 'dontRead'],
      };
    }
    case 'unsupported-here': {
      const why = s.detail ?? (ref.kind === 'file' ? 'noPath' : 'newer');
      return {
        glyph: 'dimLink',
        alert: false,
        lines: [
          {
            key: `unsupported.${why}`,
            values: {
              name,
              path: where,
              encoding: encodingIdOf(ref),
            },
          },
        ],
        actions:
          why === 'pickAgain' || why === 'noPath' || why === 'otherPlatform'
            ? [f.host === 'vscode' ? 'locate' : 'pickAgain', 'removeLink']
            : why === 'newer' || why === 'encoding'
              ? []
              : ['removeLink'],
      };
    }
    case 'blocked':
      return {
        glyph: 'warning',
        alert: true,
        lines: [
          {
            key: `blocked.${s.detail === 'virus' || s.detail === 'locked' || s.detail === 'uncHost' ? s.detail : 'denied'}`,
            values: { name },
          },
        ],
        actions: ['retry'],
      };
    case 'error':
      return {
        glyph: 'warning',
        alert: true,
        lines: [
          s.detail === 'entryMissing'
            ? { key: 'entryMissing', values: {} }
            : { key: 'raw', values: { text: s.detail ?? '' } },
        ],
        actions: linked ? ['retry', 'removeLink'] : ['removeLink'],
      };
  }
}

/**
 * The sheet's one line (3.2): links to review first, then permissions, then anything else. For
 * anything else, `linkedOnly` says whether every source in it is a linked file (the line says
 * "linked files"), or some are embedded (an embedded file, an Input node's data: "inputs")
 */
export function sheetLine(
  sources: SourceRuntime[],
  notRead: (id: string) => boolean
): {
  kind: 'review' | 'restricted' | 'permission' | 'attention';
  count: number;
  linkedOnly?: boolean;
} | null {
  const waiting = sources.filter(s => s.state === 'awaiting-approval' && !notRead(s.ref.id));
  const restricted = waiting.filter(s => s.detail === 'restricted').length;
  const awaiting = waiting.length - restricted;
  if (awaiting) return { kind: 'review', count: awaiting };
  if (restricted) return { kind: 'restricted', count: restricted };
  const permission = sources.filter(s => s.state === 'needs-permission').length;
  if (permission) return { kind: 'permission', count: permission };
  const attention = sources.filter(
    s =>
      s.state === 'missing' ||
      s.state === 'changed' ||
      s.state === 'blocked' ||
      s.state === 'error' ||
      (s.state === 'unsupported-here' && s.detail !== undefined)
  );
  if (!attention.length) return null;
  const linkedOnly = attention.every(s => {
    const ref = s.ref as { kind?: string; mode?: string };
    return ref.kind === 'file' && ref.mode === 'linked';
  });
  return { kind: 'attention', count: attention.length, linkedOnly };
}

/** A data source's text encoding id, for the line that says this build lacks it */
function encodingIdOf(ref: object): string {
  const id = (ref as { encoding?: unknown }).encoding;
  return typeof id === 'string' ? id : '';
}
