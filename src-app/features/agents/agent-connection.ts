/**
 * The agents' servers that are connected to this window, and what they ask (docs/en/architecture/
 * HOST.md, "Agents"). The host passes on their questions; the page, which knows the documents and
 * has the dialog, answers them. Desktop only, and only in a build whose host has `agentsReady`
 */
import i18n from 'i18next';
import { create } from 'zustand';
import type {
  AgentQuestion,
  AgentsEvent,
  ConnectedAgent,
  DesktopBindings,
} from '@shared/host/bindings';
import type {
  ApplyAnswer,
  CloseAnswer,
  DocumentAnswer,
  LeaveAnswer,
  ListAnswer,
  PermitAnswer,
  PictureAnswer,
  PlacedAnswer,
  RecentAnswer,
  SaveAnswer,
  ShowAnswer,
  UndoAnswer,
  UnknownAnswer,
} from '@shared/mcp/app/messages';
import { ask } from '@shared/ui/dialog-system/ask';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { untilNothingAsks } from '@features/start-questions/nothing-asks';
import { allowAgent, isAgentAllowed } from './agent-settings';
import { documentCopy } from './document-copy';
import {
  closeOpen,
  createNew,
  keepLeave,
  leaveKept,
  leaveToSave,
  openFile,
  saveOpen,
  showOpen,
} from './open-actions';
import { applyEdit, undoEdit } from './open-edits';
import { pictureOf } from './open-picture';
import { recentAnswer } from './recent-answer';
import { followUser } from './user-busy';
import { onOpenDocuments, openDocuments, openFiles, tellsOpening } from './open-documents';

/** The agents the user let in, as the sidebar shows them */
export const useConnectedAgents = create<{ agents: ConnectedAgent[] }>(() => ({ agents: [] }));

type Answer = PermitAnswer['answer'];

/** One agent's question, while the user hasn't answered: asked again, it is the same one */
interface Waiting<Chosen extends string = string> {
  /** The host's numbers of it */
  ids: Set<number>;
  title: string;
  text?: string;
  buttons: { label: string; value: Chosen }[];
  /** Keeps what the user chose */
  chose: (chosen: Chosen) => void;
}

const waiting = new Map<string, Waiting>();
/** What the user answered each session: its server may have given up waiting, and asks again */
const answered = new Map<string, Answer>();
let asking = false;

const host = () => window as Partial<DesktopBindings>;

type PageAnswer =
  | PlacedAnswer
  | SaveAnswer
  | LeaveAnswer
  | CloseAnswer
  | ListAnswer
  | RecentAnswer
  | PermitAnswer
  | DocumentAnswer
  | ApplyAnswer
  | UndoAnswer
  | ShowAnswer
  | PictureAnswer
  | UnknownAnswer;

function reply(id: number, answer: PageAnswer, files: string[] = []): void {
  void host().agentsAnswer?.(id, JSON.stringify(answer), files);
}

function settle(key: string, answer: string): void {
  const ids = waiting.get(key)?.ids ?? [];
  waiting.delete(key);
  for (const id of ids) reply(id, { answer } as PermitAnswer | LeaveAnswer);
}

/** What the user said before; *Always allow* only while it is on the settings' list */
function earlierAnswer({ session, name }: AgentQuestion): Answer | undefined {
  const answer = answered.get(session);
  return answer === 'always' && !isAgentAllowed(name) ? undefined : answer;
}

/** Whether an agent may use BinEye at all */
const permission = ({ session, name }: AgentQuestion): Waiting<Answer> => ({
  ids: new Set(),
  title:
    name === i18n.t('ui.agents.unnamed')
      ? i18n.t('ui.agents.question.titleUnnamed')
      : i18n.t('ui.agents.question.title', { name }),
  text: i18n.t('ui.agents.question.text'),
  buttons: (['once', 'always', 'no'] as const).map(value => ({
    label: i18n.t(`ui.agents.question.${value}`),
    value,
  })),
  chose(chosen) {
    answered.set(session, chosen);
    if (chosen === 'always') allowAgent(name);
  },
});

/** Whether it may save over a document's file */
const savePermission = (
  name: string,
  leave: { key: string; file: string }
): Waiting<'save' | 'no'> => ({
  ids: new Set(),
  title: i18n.t('ui.agents.save.title', { name, file: leave.file }),
  buttons: (['save', 'no'] as const).map(value => ({
    label: i18n.t(`ui.agents.save.${value}`),
    value,
  })),
  chose: chosen => keepLeave(leave.key, chosen),
});

/** Puts a question to the user, or adds to the one that waits already */
function wait<Chosen extends string>(key: string, id: number, question: Waiting<Chosen>): void {
  const one = waiting.get(key) ?? (question as unknown as Waiting);
  one.ids.add(id);
  waiting.set(key, one);
  void askWaiting();
}

/** Asks one question; it goes away with its agent's server */
async function askUser(key: string, { title, text, buttons, chose }: Waiting): Promise<void> {
  const answer = ask<string>({ title, content: text, buttons, equal: true });
  const { onClose, closeDialog } = useDialogStore.getState();
  const isShown = () => useDialogStore.getState().onClose === onClose;
  const unwatch = watchGone(() => !waiting.has(key) && isShown() && closeDialog());
  const chosen = await answer;
  unwatch();
  if (!waiting.has(key)) return;
  if (chosen) {
    chose(chosen);
    settle(key, chosen);
    // Another dialog took its place: the question waits for it. Closed by the user, it is put off
  } else if (!useDialogStore.getState().open) settle(key, 'later');
}

const goneListeners = new Set<() => void>();
function watchGone(fn: () => void): () => void {
  goneListeners.add(fn);
  return () => goneListeners.delete(fn);
}

/** Asks what waits, one after another, over nothing else that asks or tells something */
async function askWaiting(): Promise<void> {
  if (asking) return;
  asking = true;
  try {
    while (waiting.size) {
      await untilNothingAsks(() => waiting.size === 0);
      const [next] = waiting;
      if (next) await askUser(...next);
    }
  } finally {
    asking = false;
  }
}

/** The changes that wait for the user, by the host's numbers: each is called off with its server */
const changes = new Map<number, () => void>();

/** Keeps how to call a change off until it answers */
function change(id: number, start: (answer: (given: PageAnswer) => void) => () => void): void {
  let answered = false;
  const callOff = start(given => {
    // Called off, it has its answer
    if (answered) return;
    answered = true;
    changes.delete(id);
    reply(id, given);
  });
  if (answered) return;
  changes.set(id, () => {
    answered = true;
    changes.delete(id);
    callOff();
  });
}

function hear(question: AgentQuestion): void {
  const { id, session, name, request } = question;
  switch (request?.type) {
    case 'list':
      return reply(id, {
        documents: openDocuments(request.paths),
        ...(tellsOpening() ? { opening: true as const } : {}),
      });
    case 'recent':
      return void recentAnswer(request.id).then(answer => reply(id, answer));
    case 'permit': {
      const earlier = earlierAnswer(question);
      if (earlier) return reply(id, { answer: earlier });
      return wait(session, id, permission(question));
    }
    case 'document': {
      const { answer, files } = documentCopy(request.id, request.have);
      return reply(id, answer, files);
    }
    case 'apply':
      return change(id, answer => applyEdit({ session, name }, request, answer));
    case 'undo':
      return change(id, answer => undoEdit(session, request, answer));
    case 'create':
      return change(id, answer => createNew(request, answer));
    case 'open':
      return change(id, answer => openFile(request, answer));
    case 'save':
      return change(id, answer => saveOpen({ session, name }, request, answer));
    case 'saveLeave': {
      const leave = leaveToSave(session, request.id);
      if (!leave) return reply(id, { gone: true });
      const kept = leaveKept(leave.key);
      if (kept) return reply(id, { answer: kept });
      return wait(leave.key, id, savePermission(name, leave));
    }
    case 'close':
      return change(id, answer => closeOpen(request, answer));
    case 'show':
      return change(id, answer => showOpen(request, answer));
    case 'picture':
      return change(id, answer => pictureOf(request, answer));
    // The host answers these itself
    case 'about':
    case 'front':
      return;
    default:
      return reply(id, { unknown: true });
  }
}

function gone(id: number): void {
  changes.get(id)?.();
  for (const [key, { ids }] of waiting) {
    if (ids.delete(id) && !ids.size) waiting.delete(key);
  }
  goneListeners.forEach(fn => fn());
}

function onEvent(event: AgentsEvent): void {
  switch (event.type) {
    case 'question':
      return hear(event.question);
    case 'off': {
      const callOff = changes.get(event.id);
      if (!callOff) return;
      callOff();
      // Nobody waits for it, but the host counts a question until it has an answer
      return reply(event.id, { busy: true });
    }
    case 'gone':
      return gone(event.id);
    case 'agents':
      useConnectedAgents.setState({ agents: event.agents });
  }
}

/** Ends an agent's session, in every window */
export function stopAgent(session: string): void {
  void host().agentsStop?.(session);
}

let started = false;

/** Once, with the app: the host has kept what agents asked before the page was there */
export function startAgentConnection(): void {
  const { agentsReady, agentsFiles, agentsUsed } = host();
  if (started || !agentsReady || !window.bineye) return;
  started = true;
  followUser();
  window.bineye.agents = onEvent;
  void agentsReady().then(({ agents, questions }) => {
    useConnectedAgents.setState({ agents });
    questions.forEach(hear);
  });
  // Every time, also for the same files: a save puts another file in the place of the old one
  const tellFiles = () => void agentsFiles?.(openFiles());
  let queued = false;
  onOpenDocuments(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      tellFiles();
    });
  });
  tellFiles();
  const used = () => void agentsUsed?.();
  window.addEventListener('focus', used);
  if (document.hasFocus()) used();
}
