/** A calculator's node types as an agent reads them: what `add_node` takes, and each setting */
import { say } from '../headless/texts';
import { isKind } from '@/words/features/calculator/node-types/models';
import {
  nodeSettings,
  settingValues,
  type NodeSetting,
} from '@/words/features/calculator/node-types/node-settings';
import { LINK_TYPE, newNodeOfType } from '@/words/features/calculator/node-types/type-ids';

/** What a setting takes, in a sentence: an agent reads it on the node's page and in a refusal */
export function takesText({ id: param, takes }: NodeSetting): string {
  switch (takes.kind) {
    case 'switch':
      return say('mcp.edits.refusals.param.bool', { param });
    case 'choice':
      return say('mcp.edits.refusals.param.option', { param, options: takes.values.join(', ') });
    case 'range':
      return say('mcp.edits.refusals.param.range', { param, min: takes.min, max: takes.max });
    case 'several':
      return say('mcp.edits.words.takes.several', { param, options: takes.values.join(', ') });
    case 'formats':
      return say('mcp.edits.words.takes.formats', { param });
    case 'words':
      return takes.inputBits === undefined
        ? say('mcp.edits.words.takes.words', { param })
        : say('mcp.edits.words.takes.wordsOf', { param, bits: takes.inputBits });
    case 'bitRanges':
      return say('mcp.edits.words.takes.bitRanges', { param, end: takes.end });
    case 'directions':
      return say('mcp.edits.words.takes.directions', { param, apart: takes.apart });
    case 'numberSheet':
      return say('mcp.edits.words.takes.numberSheet', { param });
  }
}

/**
 * What `add_node` takes for a new node of a type, with the settings it has then, and what each
 * setting takes. A wrapping operation's flags wait for `wrap`, and are told as if it were on
 */
export function wordsTypePage(type: string): {
  add: Record<string, unknown>;
  takes: Map<string, string>;
} {
  const isLink = type === LINK_TYPE;
  const node = newNodeOfType(type, { x: 0, y: 0 }, isLink ? '' : null);
  const whole = isKind(node, 'operation') ? { ...node, wrap: true } : node;
  const params = settingValues(nodeSettings(node, undefined, new Map()));
  // A range's own id is made with the node: one given may have any
  if (Array.isArray(params.ranges))
    params.ranges = (params.ranges as object[]).map(range => ({ ...range, id: undefined }));
  delete params.link;
  return {
    add: {
      type,
      ...(isLink ? { link: say('mcp.edits.words.linkExample') } : {}),
      ...(Object.keys(params).length ? { params } : {}),
    },
    takes: new Map(
      nodeSettings(whole, undefined, new Map()).map(setting => [setting.id, takesText(setting)])
    ),
  };
}
