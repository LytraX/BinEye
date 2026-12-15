/**
 * The documentation as the rest of the app knows it: its view, a chunk of its own, and an op's
 * example as a document, for BitsMixer to open again. VS Code's build has another module in this
 * one's place (scripts/docs/vite-plugin-docs.ts): its app has the install notes alone.
 */
import { lazyPage } from './lazy-page';

export const Documentation = lazyPage(() => import('@features/docs'));

/** The document an op's page opens an example as, or null when this build has none by that name */
export async function readDocExample(name: string): Promise<unknown> {
  const { default: documents } = await import('virtual:bineye-docs/examples');
  return documents[name] ?? null;
}
