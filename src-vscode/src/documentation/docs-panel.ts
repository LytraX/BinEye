/**
 * The documentation's panel (docs/en/architecture/HOST.md, "The documentation's panel"), without
 * VS Code: there is one, made when it's first asked for and shown again after that, and what its
 * page and the editors' pages ask of it. `docs-vscode.ts` gives it VS Code's side.
 */
import type { Tool } from '@shared/domain/tools';
import { parseDocsRequest, type DocsCommand } from '@shared/docs/vscode-panel';

/** The panel's webview */
export interface DocsView {
  /** Loads the app in it: at `address`, or without one where it was */
  load(address?: string): void;
  /** Shows the panel where it is, with the focus */
  reveal(): void;
  post(command: DocsCommand): void;
}

/** Whether there are pages to go back and forward to, for the panel's buttons and their keys */
export interface DocsPlace {
  back: boolean;
  forward: boolean;
}

export interface DocsHost {
  create(): DocsView;
  setPlace(place: DocsPlace): void;
  /** An untitled document of `tool` with this text */
  openExample(tool: Tool, text: string): void;
  openSettings(): void;
}

export class DocsPanel {
  private view: DocsView | null = null;
  /** The page takes messages */
  private ready = false;
  /** Asked for before that */
  private waiting: string | null = null;

  constructor(private readonly host: DocsHost) {}

  /** Shows the panel, at `address` when there is one, else at the page it has */
  open(address?: string): void {
    if (!this.view) {
      const view = this.host.create();
      this.attach(view);
      view.load(address);
      return;
    }
    this.view.reveal();
    if (!address) return;
    if (this.ready) this.view.post({ type: 'bineye.docs.show', address });
    else this.waiting = address;
  }

  /** A panel VS Code kept over a reload of its window */
  restore(view: DocsView): void {
    this.attach(view);
    view.load();
  }

  /** The user closed `view` */
  closed(view: DocsView): void {
    if (this.view === view) this.attach(null);
  }

  go(delta: -1 | 1): void {
    if (this.ready) this.view?.post({ type: 'bineye.docs.go', delta });
  }

  /** A message of the panel's page; true when it was one of the documentation's */
  receive(message: unknown): boolean {
    const request = parseDocsRequest(message);
    if (!request) return false;
    switch (request.type) {
      case 'bineye.docs.open':
        this.open(request.address);
        break;
      case 'bineye.docs.place':
        this.ready = true;
        this.host.setPlace({ back: request.back, forward: request.forward });
        if (this.waiting) this.view?.post({ type: 'bineye.docs.show', address: this.waiting });
        this.waiting = null;
        break;
      case 'bineye.docs.example':
        this.host.openExample(request.tool, request.text);
        break;
      case 'bineye.docs.settings':
        this.host.openSettings();
        break;
      case 'bineye.docs.reload':
        this.ready = false;
        this.view?.load();
        break;
    }
    return true;
  }

  /** A message of an editor's page: it can ask for the documentation, and nothing else of it */
  receiveFromEditor(message: unknown): boolean {
    const request = parseDocsRequest(message);
    if (request?.type !== 'bineye.docs.open') return false;
    this.open(request.address);
    return true;
  }

  private attach(view: DocsView | null): void {
    this.view = view;
    this.ready = false;
    this.waiting = null;
    this.host.setPlace({ back: false, forward: false });
  }
}
