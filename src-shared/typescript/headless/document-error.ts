/** Why a document can't be read, in the app's words */
import { hasText, say } from './texts';
import type { RunError } from './output';

export function withDocumentText(error: RunError): RunError & { text: string } {
  const { key, values } = error;
  const text = hasText(key)
    ? say(key, values)
    : say('tools.bitsmixer.document.container.other', { code: key.split('.').pop() });
  return { ...error, text };
}
