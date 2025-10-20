import i18n from 'i18next';
import { isWordsDocumentData, WordsDocumentData } from '@shared/tools/words/domain/sheet';
import { BinEyeTools } from '@shared/domain/tools';
import { isValidJson } from '@shared/utils/json';
import { showSnack } from '@shared/ui/snack';
import pkg from '@root/package.json';
import { BineyeDocumentData, isBinEyeDocumentData } from './document';

type DocumentLoaderResult =
  | ({
      success: true;
      navigationRoute: string;
    } & {
      tool: typeof BinEyeTools.Words;
      data: WordsDocumentData;
    })
  | {
      success: false;
      error: string;
    };

export function tryLoadDocumentData({
  data,
  showErrorSnack = true,
}: {
  data: unknown;
  showErrorSnack?: boolean;
}): DocumentLoaderResult {
  const error = (message: string): DocumentLoaderResult => {
    if (showErrorSnack) {
      showSnack(message, { variant: 'error' });
    }

    return { success: false, error: message };
  };

  let docData: unknown;

  if (typeof data === 'string') {
    const validation = isValidJson<BineyeDocumentData>(data);
    if (!validation.valid) {
      return error(i18n.t('messages.document.load.invalidJson'));
    }

    docData = validation.data;
  } else {
    docData = data;
  }

  if (!isBinEyeDocumentData(docData)) {
    return error(i18n.t('messages.document.load.invalidStructure', { tool: pkg.displayName }));
  }

  if (isWordsDocumentData(docData)) {
    return {
      success: true,
      data: docData,
      tool: BinEyeTools.Words,
      navigationRoute: '/tools/words',
    };
  }

  return error(i18n.t('messages.document.load.notToolDocument'));
}
