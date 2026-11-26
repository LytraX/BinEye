import i18n from 'i18next';
import { DocumentReadError, DocumentV2, parseDocument } from '@shared/format/words';
import { BinEyeTools } from '@shared/tools/words/bineye-tools';
import { showSnack } from '@shared/ui/snack';
import pkg from '@root/package.json';

type DocumentLoaderResult =
  | ({
      success: true;
      navigationRoute: string;
    } & {
      tool: typeof BinEyeTools.Words;
      data: DocumentV2;
    })
  | {
      success: false;
      error: string;
    };

function errorMessage(error: DocumentReadError): string {
  switch (error.code) {
    case 'invalidJson':
      return i18n.t('messages.document.load.invalidJson');
    case 'invalidStructure':
      return i18n.t('messages.document.load.invalidStructure', { tool: pkg.displayName });
    case 'newerVersion':
      return i18n.t('messages.document.load.newerVersion', { tool: pkg.displayName });
    case 'invalidValue':
      return error.node !== undefined
        ? i18n.t('messages.document.load.invalidNodeValue', {
            sheet: error.sheet.displayName,
            node: error.node,
          })
        : i18n.t('messages.document.load.invalidSheetValue', { sheet: error.sheet.displayName });
    case 'notToolDocument':
      return i18n.t('messages.document.load.notToolDocument');
  }
}

/**
 * Read a document for every entry point (Open, desktop start arguments, VS Code): file text or
 * parsed JSON, any supported version, upgraded to v2 (see @shared/format/words).
 */
export function tryLoadDocumentData({
  data,
  showErrorSnack = true,
}: {
  data: unknown;
  showErrorSnack?: boolean;
}): DocumentLoaderResult {
  const result = parseDocument(data);

  if (!result.success) {
    const message = errorMessage(result.error);

    if (showErrorSnack) {
      showSnack(message, { variant: 'error' });
    }

    return { success: false, error: message };
  }

  return {
    success: true,
    data: result.document,
    tool: BinEyeTools.Words,
    navigationRoute: '/tools/words',
  };
}
