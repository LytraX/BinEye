/**
 * A tool drawn under the page shown, unseen, for an agent's picture of a sheet in it: its canvas is
 * measured as it is on the screen, and the page shown stays where it is
 */
import { create } from 'zustand';
import type { Tool } from '@shared/domain/tools';

export const useDrawnTool = create<{ tool: Tool | null }>()(() => ({ tool: null }));
