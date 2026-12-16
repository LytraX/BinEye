/**
 * What the app asks VS Code's extension of the documentation (`@shared/docs/vscode-panel`): an
 * editor its panel, at a page, and the panel an example in an editor, the settings, or itself again.
 */
import type { Tool } from '@shared/domain/tools';
import type { DocsRequest } from '@shared/docs/vscode-panel';
import { vscodeApi } from '@utils/system';

export const askExtension = (request: DocsRequest) => vscodeApi?.postMessage(request);

export const openDocsPanel = (address: string) =>
  askExtension({ type: 'bineye.docs.open', address });

/** `text`: the document as its file has it; a BitsMixer document's manifest as JSON */
export const openExampleInEditor = (tool: Tool, text: string) =>
  askExtension({ type: 'bineye.docs.example', tool, text });

export const reloadDocsPanel = () => askExtension({ type: 'bineye.docs.reload' });
