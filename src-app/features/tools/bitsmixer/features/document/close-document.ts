import { showSnack } from '@shared/ui/snack';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { docErrorText } from './document-errors';
import { documents } from './document';

/**
 * The document goes, and a new one nobody touched takes its place: the app counts that as none.
 * Gives why it stays, where it does
 */
export async function closeDocument(): Promise<string | null> {
  const doc = useDocStore.getState();
  doc.set({ closing: true });
  try {
    await documents.newDocument();
    return null;
  } catch (error) {
    // It stays open, with the reason in its message line; the start screen is what shows now
    const text = docErrorText(error);
    doc.set({ message: { kind: 'error', text } });
    showSnack(text, { variant: 'error' });
    return text;
  } finally {
    doc.set({ closing: false });
  }
}
