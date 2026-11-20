/**
 * The parameters whose field holds a text the check refuses (task 118 fix 1): the field shows it
 * red and doesn't send it, so the node's output still comes from the parameter's last good value.
 * The node's status says so (status-model.ts, `draft`). Not part of the document: a draft lives
 * as long as its field.
 */
import { create } from 'zustand';

interface ParamDraftsState {
  /** By node, then by parameter: the draft's problem */
  drafts: Record<string, Record<string, string>>;
  setDraft(node: string, param: string, problem: string | null): void;
}

export const useParamDrafts = create<ParamDraftsState>()((set, get) => ({
  drafts: {},
  setDraft(node, param, problem) {
    const before = get().drafts[node]?.[param] ?? null;
    if (before === problem) return;
    set(s => {
      const forNode = { ...s.drafts[node] };
      if (problem === null) delete forNode[param];
      else forNode[param] = problem;
      const drafts = { ...s.drafts };
      if (Object.keys(forNode).length === 0) delete drafts[node];
      else drafts[node] = forNode;
      return { drafts };
    });
  },
}));
