import { create } from 'zustand';

export const useReportOutput = create<{
  load: number;
  html: ReadonlyMap<string, string>;
  publish: (load: number, id: string, html: string) => void;
}>(set => ({
  load: -1,
  html: new Map(),
  publish: (load, id, html) =>
    set(state => {
      if (state.load === load && state.html.get(id) === html) return state;
      const next = new Map(state.load === load ? state.html : undefined);
      next.set(id, html);
      return { load, html: next };
    }),
}));
