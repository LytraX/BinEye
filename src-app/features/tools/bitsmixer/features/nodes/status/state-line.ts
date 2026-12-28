/**
 * A node's state in words: its line in the status popover.
 */
import type { TranslationKey } from '@i18n';
import { errorText, opText, specOf } from '@shared/tools/bitsmixer/ops';
import { currentSheet } from '@/bitsmixer/stores/sheet-store';
import { chainErrorText, chainPath } from '@shared/tools/bitsmixer/chain-path';
import { flowOf } from '@shared/tools/bitsmixer/edit/wires';
import { isBypassed } from '@shared/tools/bitsmixer/edit/bypass';
import { repeating } from '@shared/tools/bitsmixer/edit/repeat';
import type { BmRepeatFacts } from '@shared/tools/bitsmixer/client/types';
import { alphabetName } from '@shared/tools/bitsmixer/alphabet';
import { cutLine, repeatLimitLine } from '@shared/tools/bitsmixer/limit-text';
import { formatSize } from '@shared/utils/format-size';
import { useLibraryStore } from '@/bitsmixer/stores/library-store';
import { secondsLeft, type ParamDraft, type StatusState } from './status-model';
import { caseText } from '@/bitsmixer/features/library/chain-row';
import { waitedPortName } from '../port-hover';
import { asTr, type Tr } from '@shared/tools/bitsmixer/tr';

/** A draft's line: the parameter, its problem, and what the output uses (an alphabet by name) */
function draftLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  opId: string,
  draft: ParamDraft
): string {
  const p = specOf(opId)?.params.find(x => x.id === draft.param);
  const values = {
    param: opText(opId, `params.${draft.param}.label`),
    problem: draft.problem,
    value: draft.kept,
  };
  if (!p?.alphabet) return t('tools.bitsmixer.status.draft', values);
  const name = alphabetName(p.alphabet.size, draft.kept);
  if (name && p.visibleWhen) {
    const full = opText(opId, `params.${p.visibleWhen.param}.values.${name}`);
    const cut = full.indexOf(' (');
    return t('tools.bitsmixer.status.draftNamed', {
      ...values,
      name: cut > 0 ? full.slice(0, cut) : full,
    });
  }
  return t('tools.bitsmixer.status.draftAlphabet', values);
}

function timeText(t: (key: TranslationKey, v?: Record<string, unknown>) => string, s: number) {
  return s < 90
    ? t('tools.bitsmixer.status.seconds', { n: s })
    : t('tools.bitsmixer.status.minutes', { n: Math.round(s / 60) });
}

/** How far an op that searches is: "Searching: 43%", then "Trying possible code 37 of 210" */
export function searchLine(
  t: Tr,
  { done = 0, total = 0, search }: Pick<StatusState, 'done' | 'total' | 'search'>
): string {
  return search && search.at > 0
    ? t('tools.bitsmixer.status.trying', {
        at: search.at.toLocaleString('en-US'),
        of: search.of.toLocaleString('en-US'),
      })
    : t('tools.bitsmixer.status.searching', {
        percent: total > 0 ? Math.floor((Math.min(done, total) / total) * 100) : 0,
      });
}

/** How many of an animation's frames are made: "Frame 37 of 300" */
export function framesLine(
  t: Tr,
  { done = 0, total = 0 }: Pick<StatusState, 'done' | 'total'>
): string {
  return t('tools.bitsmixer.status.frames', {
    done: done.toLocaleString('en-US'),
    total: total.toLocaleString('en-US'),
  });
}

/** One state's line in the popover (and the running ring's hover text) */
export function stateLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  state: StatusState,
  nodeId: string,
  opId: string | undefined,
  title: string,
  elapsedMs: number
): string {
  const tr = asTr(t);
  switch (state.kind) {
    case 'chainOpaque':
    case 'chainChanged':
      return state.notice ? t(state.notice.key, state.notice.values) : '';
    case 'running': {
      const done = state.done ?? 0;
      const total = state.total ?? 0;
      // A chain run per item or repeating: its own name, with the item ("item 312 of 10,000")
      // or the pass; inlined, the inner node that runs
      const sheet = currentSheet();
      const shown = sheet.nodes.find(n => n.id === nodeId);
      const typing = shown?.kind === 'chain' ? flowOf(sheet, nodeId).typing : undefined;
      const group =
        shown?.kind === 'chain' &&
        !isBypassed(shown) &&
        (repeating(shown) || (typing?.ok && typing.lifted));
      const inner = group ? null : chainPath(sheet, nodeId, state.inner, state.innerOp);
      if (inner) title = inner.titles.join(' › ');
      if (group) {
        const item =
          state.items && total > 0
            ? t('tools.bitsmixer.list.chainProgress' as TranslationKey, {
                item: Math.min(done + 1, Math.max(total, 1)).toLocaleString('en-US'),
                items: total.toLocaleString('en-US'),
              })
            : '';
        if (state.repeat) {
          const pass = t('tools.bitsmixer.repeat.running', {
            node: title,
            pass: state.repeat.passes || 1,
          });
          return item ? `${pass}, ${item}` : pass;
        }
        return item
          ? `${title}: ${item}`
          : t('tools.bitsmixer.status.runningUnknown', { node: title });
      }
      // A repeat: the pass under way, with that pass's progress
      if (state.repeat) {
        const pass = state.repeat.passes || 1;
        return total > 0
          ? t('tools.bitsmixer.repeat.runningOf', {
              node: title,
              pass,
              done: formatSize(done),
              total: formatSize(total),
            })
          : t('tools.bitsmixer.repeat.running', { node: title, pass });
      }
      if (!(total > 0)) return t('tools.bitsmixer.status.runningUnknown', { node: title });
      // Run per item: "3,412 of 10,000 items"
      if (state.items) {
        return `${title}: ${t('tools.bitsmixer.list.progress', {
          done: done.toLocaleString('en-US'),
          items: total.toLocaleString('en-US'),
        })}`;
      }
      if (state.search) return `${title}: ${searchLine(tr, state)}`;
      if (state.frames) return `${title}: ${framesLine(tr, state)}`;
      const left = secondsLeft(done, total, elapsedMs);
      const values = { node: title, done: formatSize(done), total: formatSize(total) };
      return left === null
        ? t('tools.bitsmixer.status.running', values)
        : t('tools.bitsmixer.status.runningLeft', { ...values, time: timeText(t, left) });
    }
    case 'inputError':
    case 'limitError': {
      const limit = repeatLimitLine(t, state.cut, state.repeat);
      if (limit !== null) return limit;
      if (!state.error) return '';
      const sheet = currentSheet();
      return sheet.nodes.some(n => n.id === nodeId && n.kind === 'chain')
        ? chainErrorText(sheet, nodeId, state.error, state.innerOp)
        : errorText({ ...state.error, node: nodeId }, opId);
    }
    case 'checksFailed':
      // A plural (checksFailed_one, _other): its base key isn't one of the typed keys
      return t('tools.bitsmixer.status.checksFailed' as never, {
        count: state.checks?.length ?? 0,
      });
    case 'repeat':
      return state.repeat ? stopLine(t, state.repeat, nodeId, opId) : '';
    case 'noInput':
      if (state.port) {
        return t('tools.bitsmixer.status.noInput', {
          port:
            waitedPortName(
              currentSheet().nodes.find(n => n.id === nodeId),
              state.port
            ) ?? (opId ? opText(opId, `ports.${state.port}.label`) : state.port),
        });
      }
      return state.error ? errorText({ ...state.error, node: nodeId }, opId) : '';
    case 'damagedValue':
      return t(
        state.damaged === 'picture'
          ? 'tools.bitsmixer.status.damagedPicture'
          : 'tools.bitsmixer.status.damagedValue'
      );
    case 'cut':
      return cutLine(t, state.cut);
    case 'truncated':
      return t('tools.bitsmixer.status.truncatedRuns', {
        count: (state.count ?? 0).toLocaleString('en-US'),
      });
    case 'weakKey':
      return t(
        state.weak === 1
          ? 'tools.bitsmixer.status.weakKey'
          : state.weak === 2
            ? 'tools.bitsmixer.status.semiWeakKey'
            : 'tools.bitsmixer.status.singleDesKey'
      );
    case 'desktopOnly':
      return t('tools.bitsmixer.status.desktopOnly');
    case 'spilling':
      return t('tools.bitsmixer.status.spilling', { size: formatSize(state.spilled ?? 0) });
    case 'slower':
      return t('tools.bitsmixer.status.slower', { factor: state.factor ?? '' });
    case 'singleThreaded':
      return t('tools.bitsmixer.status.singleThreaded');
    case 'draft':
      return state.draft && opId ? draftLine(t, opId, state.draft) : '';
    case 'bypassed':
      return t('tools.bitsmixer.status.bypassed');
    case 'chainNewer':
    case 'chainChangedHere':
    case 'chainBothChanged':
    case 'chainNotInLibrary':
    case 'chainMadeByNewer':
    case 'chainNotShipped':
      return caseText(tr, MARK_CASES[state.kind], sourceName(state)) ?? '';
    case 'chainSourceUnreadable': {
      const node = currentSheet().nodes.find(n => n.id === nodeId);
      const entry =
        node?.kind === 'chain'
          ? useLibraryStore.getState().entries?.find(e => e.id === node.definition.id)
          : undefined;
      const reason =
        entry && !entry.ok ? t(entry.reason.key as TranslationKey, entry.reason.values) : '';
      return caseText(tr, 'sourceUnreadable', 'library', reason) ?? '';
    }
    default:
      return '';
  }
}

/** The case each mark's state says, in the one vocabulary of cases */
const MARK_CASES = {
  chainNewer: 'newerAtSource',
  chainChangedHere: 'changedHere',
  chainBothChanged: 'bothChanged',
  chainNotInLibrary: 'notInLibrary',
  chainMadeByNewer: 'madeByNewer',
  chainNotShipped: 'notShipped',
} as const;

/** The source a chain's mark names: BinEye for a built-in chain, else the library */
export function sourceName(state: StatusState): 'library' | 'builtIn' {
  return state.origin === 'builtIn' ? 'builtIn' : 'library';
}

/** Why a repeat stopped, in words */
function stopLine(
  t: (key: TranslationKey, v?: Record<string, unknown>) => string,
  facts: BmRepeatFacts,
  nodeId: string,
  opId: string | undefined
): string {
  const pass = facts.passes;
  const last = facts.last ?? 0;
  const error = facts.error ? errorText({ ...facts.error, node: nodeId }, opId) : '';
  switch (facts.stop) {
    case 'fails':
      return t('tools.bitsmixer.repeat.stop.fails', { pass, last, error });
    case 'same':
      return last === pass && pass === 1
        ? t('tools.bitsmixer.repeat.stop.sameFirst')
        : t('tools.bitsmixer.repeat.stop.same', { pass, last });
    case 'text':
      return last === 1 && pass === 1
        ? t('tools.bitsmixer.repeat.stop.textFirst')
        : t('tools.bitsmixer.repeat.stop.text', { pass, last });
    case 'count':
      return t('tools.bitsmixer.repeat.stop.count', { last });
    case 'time':
      return t('tools.bitsmixer.repeat.stop.time', { last });
    case 'error':
      return t('tools.bitsmixer.repeat.stop.error', { pass, error });
    case 'max':
    case 'size':
      // The limit's own line says it (limitError)
      return '';
    default:
      return t('tools.bitsmixer.repeat.stop.other', { last });
  }
}
