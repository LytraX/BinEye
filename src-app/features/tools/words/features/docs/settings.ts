/**
 * What can be set on each node, for its page: the name the node has for it, the values it's chosen
 * from and the one a new node has. The operations' come from the same tables the node's body reads.
 */
import { BitOperations, DefaultIntConverters, type BitOperation } from '@shared/domain/blocks';
import type { CalculatorNode } from '@shared/tools/words/domain/nodes';
import type { DocNodeSetting } from '@shared/docs/nodes-reference';
import {
  BIT_RANGE_MAX_END,
  COMPOSER_WORD_BITS,
  COMPOSER_WORD_COUNTS,
  type StoredFloatFormat,
  type StoredFloatRounding,
} from '@shared/format/words';
import type { TranslationKey } from '@i18n';
import { FLOAT_FORMATS } from '@shared/utils/float/formats';
import {
  getNodeDynamicInputCountDefinitions,
  operationFlagLabelKey,
  operationFlagMark,
  type OperationNode,
} from '@shared/tools/words/node-types/operation/model';
import {
  amountFamilyOf,
  hasTargetWidthPicker,
  isWrappingOperation,
  raisableFlags,
  TARGET_WIDTHS,
} from '@shared/tools/words/node-types/operation/operations';
import { FLOAT_FORMAT_ORDER } from '@shared/tools/words/node-types/operation/float-format';
import {
  hasRoundingRow,
  isFloatOperation,
} from '@shared/tools/words/node-types/operation/float-operations';
import { isKind } from '@shared/tools/words/node-types/models';
import {
  nodeSettings as editSettings,
  type NodeSetting as EditSetting,
} from '@shared/tools/words/edit/node-settings';
import {
  LED_COLOR_CHOICES,
  LED_DEFAULT_COLOR,
} from '@shared/tools/words/node-types/monitor-led/model';
import type { SettingName, OwnSettingName } from '@i18n/languages/en/docs-words';
import type { EntryKey } from './examples';
import type { WordsTexts } from './words-of';

/** A setting, and where a node's body shows it: the field it's kept in, and its value there */
export interface NodeSetting extends DocNodeSetting {
  row?: { field: string; value: string };
}

const ROUNDING_KEYS: Record<StoredFloatRounding, TranslationKey> = {
  'nearest-even': 'tools.words.nodes.floatRoundingMode.nearestEven',
  'toward-zero': 'tools.words.nodes.floatRoundingMode.towardZero',
  up: 'tools.words.nodes.floatRoundingMode.up',
  down: 'tools.words.nodes.floatRoundingMode.down',
};

/** "Carry (CY)", as the flag's row on the node reads */
export const flagName = (
  flag: ReturnType<typeof raisableFlags>[number],
  operation: BitOperation,
  { t }: WordsTexts
) => `${t(operationFlagLabelKey(flag))} (${operationFlagMark(flag, operation)})`;

const counts = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

function operationSettings(node: OperationNode, words: WordsTexts): NodeSetting[] {
  const { t, docs } = words;
  const { operation } = node;
  const { settings, settingNames, settingTypes: types, settingValues: values } = docs;
  const bits = (n: number) => t('tools.words.nodes.operationTargetBitsOption', { bits: n });
  const formats = FLOAT_FORMAT_ORDER.map(name => FLOAT_FORMATS[name].label);
  const labelOf = (name: StoredFloatFormat) => FLOAT_FORMATS[name].label;
  const onOff = (on: boolean | undefined) => (on ? values.on : values.off);
  /** A setting with a row on the node: what the row shows is the default on a new one */
  const row = (
    id: SettingName,
    field: keyof OperationNode,
    name: TranslationKey,
    type: string,
    value: string,
    options?: string[]
  ): NodeSetting => ({
    id,
    name: t(name),
    type,
    text: settings[id],
    ...(options ? { values: options } : {}),
    default: value,
    row: { field, value },
  });

  const list: (NodeSetting | false)[] = [];
  const dynamic = getNodeDynamicInputCountDefinitions(node);
  list.push(
    dynamic.supportsDynamicInputs && {
      id: 'inputs',
      name: settingNames.inputs,
      type: types.number,
      text: settings[operation === BitOperations.Mux ? 'muxInputs' : 'inputs'],
      values: counts(dynamic.minInputs, dynamic.maxInputs),
      default: String(node.inputCount),
    }
  );
  const auto = t('tools.words.nodes.floatFormatAuto');
  list.push(
    isFloatOperation(operation) &&
      row(
        operation === BitOperations.IntToFloat ? 'resultFormat' : 'format',
        'format',
        'tools.words.nodes.floatFormat',
        types.choice,
        node.format ? labelOf(node.format) : auto,
        [auto, ...formats]
      ),
    node.targetFormat !== undefined &&
      row(
        'targetFormat',
        'targetFormat',
        'tools.words.nodes.floatTargetFormat',
        types.choice,
        labelOf(node.targetFormat),
        formats
      ),
    hasTargetWidthPicker(operation) &&
      node.targetBits !== undefined &&
      row(
        operation === BitOperations.FloatToInt ? 'integerBits' : 'targetBits',
        'targetBits',
        'tools.words.nodes.operationTargetBits',
        types.choice,
        bits(node.targetBits),
        TARGET_WIDTHS.map(bits)
      ),
    operation === BitOperations.FloatToInt &&
      row(
        'unsigned',
        'unsigned',
        'tools.words.nodes.floatUnsigned',
        types.switch,
        onOff(node.unsigned)
      ),
    hasRoundingRow(operation) &&
      row(
        'rounding',
        'rounding',
        'tools.words.nodes.floatRounding',
        types.choice,
        t(ROUNDING_KEYS[node.rounding ?? 'nearest-even']),
        Object.values(ROUNDING_KEYS).map(key => t(key))
      )
  );
  const amount = amountFamilyOf(operation);
  list.push(
    amount !== null &&
      node.amount !== undefined &&
      row(amount, 'amount', 'tools.words.nodes.operationAmount', types.number, String(node.amount)),
    isWrappingOperation(operation) &&
      row('wrap', 'wrap', 'tools.words.nodes.operationWrap', types.switch, onOff(node.wrap))
  );
  const flags = raisableFlags(operation);
  list.push(
    flags.length > 0 && {
      id: 'flags',
      name: settingNames.flags,
      type: types.list,
      text: settings[isWrappingOperation(operation) ? 'wrapFlags' : 'flags'],
      values: flags.map(flag => flagName(flag, operation, words)),
      default: values.none,
    }
  );
  return list.filter(setting => setting !== false);
}

/** What an edit calls a setting where the page has another name for it; null for a part of one */
const EDIT_IDS: Partial<Record<SettingName, string | null>> = {
  ...{ shift: 'amount', rotate: 'amount', bit: 'amount' },
  ...{ resultFormat: 'format', integerBits: 'targetBits' },
  ...{ sign: 'signed', state: 'on', ledColor: 'color' },
  ...{ rangeStart: null, rangeLength: null },
};

/** A setting with what an edit calls it and the values it's chosen from */
function withKey(setting: NodeSetting, own: readonly EditSetting[]): NodeSetting {
  const id = EDIT_IDS[setting.id as SettingName];
  if (id === null) return setting;
  const key = id ?? setting.id;
  if (!setting.values) return { ...setting, key: { id: key } };
  // A link's sign is its sheet's, which a node alone doesn't have
  const takes = own.find(one => one.id === key)?.takes;
  const values =
    key === 'signed'
      ? [false, true]
      : takes?.kind === 'range'
        ? setting.values.map(Number)
        : takes && 'values' in takes
          ? takes.values
          : [];
  if (values.length !== setting.values.length)
    throw new Error(`"${setting.id}": its values' names aren't those an edit takes`);
  return { ...setting, key: { id: key, values } };
}

/** What can be set on `node`, the one the entry makes or an example's */
export function nodeSettings(
  key: EntryKey,
  node: CalculatorNode,
  words: WordsTexts
): NodeSetting[] {
  // Wrapping, a node has the settings that wait for it too
  const whole = isKind(node, 'operation') ? { ...node, wrap: true } : node;
  const own = editSettings(whole, undefined, new Map());
  return pageSettings(key, node, words).map(setting => withKey(setting, own));
}

function pageSettings(key: EntryKey, node: CalculatorNode, words: WordsTexts): NodeSetting[] {
  if (isKind(node, 'operation')) return operationSettings(node, words);
  const { t, docs } = words;
  const { settings, settingTypes: types, settingValues: values } = docs;
  const own = (
    id: OwnSettingName,
    type: string,
    rest: Pick<NodeSetting, 'values' | 'default'> = {},
    text: SettingName = id
  ): NodeSetting => ({ id, name: docs.settingNames[id], type, text: settings[text], ...rest });
  const signs = [values.unsigned, values.signed];

  if (isKind(node, 'composer.integer-words')) {
    const bits = (n: number) => t('tools.words.nodes.integerWordsComposer.bits', { bits: n });
    const { wordCount, wordBits } = node;
    if (wordCount === undefined || wordBits === undefined) return [];
    return [
      {
        id: 'wordCount',
        name: t('tools.words.nodes.integerWordsComposer.wordCount'),
        type: types.choice,
        text: settings.wordCount,
        values: COMPOSER_WORD_COUNTS.map(String),
        default: String(wordCount),
        row: { field: 'wordCount', value: String(wordCount) },
      },
      {
        id: 'wordBits',
        name: t('tools.words.nodes.integerWordsComposer.wordBits'),
        type: types.choice,
        text: settings.wordBits,
        values: COMPOSER_WORD_BITS.map(bits),
        default: bits(wordBits),
        row: { field: 'wordBits', value: bits(wordBits) },
      },
    ];
  }

  switch (key) {
    case 'number':
      return [
        own('sign', types.choice, { values: signs, default: values.unsigned }),
        own('formats', types.list, { default: values.none }),
        own('link', types.sheet, { default: values.none }),
      ];
    case 'number.link':
      return [
        own('sign', types.choice, { values: signs }, 'linkSign'),
        own('formats', types.list, { default: values.none }),
        own('link', types.sheet),
      ];
    case 'reroute':
      return [own('directions', types.angles, { default: values.leftToRight })];
    case 'switch':
      return [own('state', types.switch, { default: values.off })];
    case 'selector.integer-words':
      return [own('words', types.list, { default: values.none })];
    case 'selector.bit-range': {
      const range = isKind(node, 'selector.bit-range') ? node.ranges?.[0] : undefined;
      return [
        own('rangeStart', `0–${BIT_RANGE_MAX_END - 1}`, { default: String(range?.start) }),
        own('rangeLength', `1–${BIT_RANGE_MAX_END}`, { default: String(range?.length) }),
        own('ranges', docs.settingTypes.list),
      ];
    }
    case 'monitor.number':
      return [
        own('sign', types.choice, { values: signs, default: values.signed }, 'monitorSign'),
        own('formats', types.list, { default: DefaultIntConverters.join(', ') }),
      ];
    case 'monitor.led':
      return [
        {
          id: 'ledColor',
          name: t('tools.words.nodes.ledColor'),
          type: types.choice,
          text: settings.ledColor,
          values: LED_COLOR_CHOICES.map(color => t(`tools.words.nodes.ledColors.${color}`)),
          default: t(`tools.words.nodes.ledColors.${LED_DEFAULT_COLOR}`),
        },
      ];
    default:
      return [];
  }
}
