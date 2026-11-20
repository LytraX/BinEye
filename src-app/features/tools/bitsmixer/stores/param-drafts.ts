/**
 * The parameters whose field holds a text the check refuses (task 118 fix 1): the field shows it
 * red and doesn't send it, so the node's output still comes from the parameter's last good value.
 * The node's status says so (status-model.ts, `draft`). Not part of the document.
 *
 * The active sheet's drafts (task 119): each draft's problem, and its text, so a field drawn again
 * (the sheet shown again after another one) starts from it. A sheet left keeps its drafts
 * (`snapshot`) and gets them back when it's shown again (`restore`; sheets-store.ts).
 */
import { create } from 'zustand';

/** A sheet's drafts: by node, then by parameter */
export interface DraftsSnapshot {
  /** The draft's problem */
  drafts: Record<string, Record<string, string>>;
  /** The draft's text */
  texts: Record<string, Record<string, string>>;
}

interface ParamDraftsState extends DraftsSnapshot {
  /** A draft held (its problem and its text), or none (`problem` null) */
  setDraft(node: string, param: string, problem: string | null, text?: string | null): void;
  snapshot(): DraftsSnapshot;
  restore(s: DraftsSnapshot): void;
  reset(): void;
}

function withEntry(
  map: Record<string, Record<string, string>>,
  node: string,
  param: string,
  value: string | null
): Record<string, Record<string, string>> {
  const forNode = { ...map[node] };
  if (value === null) delete forNode[param];
  else forNode[param] = value;
  const next = { ...map };
  if (Object.keys(forNode).length === 0) delete next[node];
  else next[node] = forNode;
  return next;
}

export const EMPTY_DRAFTS: DraftsSnapshot = { drafts: {}, texts: {} };

export const useParamDrafts = create<ParamDraftsState>()((set, get) => ({
  drafts: {},
  texts: {},
  setDraft(node, param, problem, text = null) {
    const s = get();
    const held = problem === null ? null : text;
    if ((s.drafts[node]?.[param] ?? null) === problem && (s.texts[node]?.[param] ?? null) === held)
      return;
    set({
      drafts: withEntry(s.drafts, node, param, problem),
      texts: withEntry(s.texts, node, param, held),
    });
  },
  snapshot() {
    const { drafts, texts } = get();
    return { drafts, texts };
  },
  restore(s) {
    set({ drafts: s.drafts, texts: s.texts });
  },
  reset() {
    set({ ...EMPTY_DRAFTS });
  },
}));
