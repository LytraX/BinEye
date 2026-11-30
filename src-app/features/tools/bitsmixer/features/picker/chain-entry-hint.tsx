/**
 * A chain entry's hover in the picker (bitsmixer-chains.md 5.1): where it comes from first ("Built
 * in", "In the library", "In this document only"), then its description and longer text, its
 * signature, and "3 uses in this document · 4 of 4 checks passed", or what the document's version
 * is against its source ("A newer version is in the library"). The checks run when the hover opens
 * (chain-checks.ts, never stored); while they run, the line says so.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HintOverlay } from '@ui/controls/hint-tooltip';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { portsOf } from '@shared/tools/bitsmixer/chain-compare';
import { versionKey } from '@shared/tools/bitsmixer/chain-edit';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { usesOf } from '@/bitsmixer/stores/open-chain';
import { builtInVersions } from '@/bitsmixer/stores/builtin-versions';
import { chainPortLabel } from '@/bitsmixer/stores/chain-interface';
import { caseText } from '@/bitsmixer/features/library/chain-row';
import { checksWords } from '@/bitsmixer/features/library/chain-checks';
import { useChainChecks, type ChecksState } from '@/bitsmixer/features/library/use-chain-checks';

/** The pause before the hover shows, as the app's hover texts */
const HINT_DELAY_MS = 100;

type Tr = (key: string, values?: Record<string, unknown>) => string;

/** Where a listed chain comes from, in words */
export function listedOrigin(t: Tr, c: ListedChain): string {
  const L = 'tools.bitsmixer.library';
  if (c.place === 'document')
    return c.origin === 'builtIn' ? t(`${L}.mark.notShipped`) : t(`${L}.origin.document`);
  return t(`${L}.origin.${c.origin}`);
}

/** A chain's signature in words: "PEM · text → DER · bytes" */
export function signatureWords(t: Tr, version: ChainDoc): string {
  const ports = [...portsOf(version).values()];
  const side = (s: 'in' | 'out') =>
    ports
      .filter(p => p.side === s)
      .map(p =>
        t('tools.bitsmixer.library.update.port', {
          name: chainPortLabel(version, { port: p.port, name: p.name }),
          type: p.type,
        })
      )
      .join(t('tools.bitsmixer.library.update.listSeparator'));
  return t('tools.bitsmixer.picker.chains.signature', {
    inputs: side('in') || t('tools.bitsmixer.library.update.noLine'),
    outputs: side('out') || t('tools.bitsmixer.library.update.noLine'),
  });
}

/** How many instances the document has of a chain, on its sheets and inside its other chains */
export function chainUses(c: ListedChain): number {
  return c.inDocument.reduce((n, v) => n + usesOf(v), 0);
}

/** The checks' words: running, the count, or why they couldn't run */
export function checksLine(t: Tr, s: ChecksState): string {
  if (s.state === 'running') return t('tools.bitsmixer.library.update.checksRunning');
  if (s.state === 'failed')
    return t('tools.bitsmixer.library.update.checksFailedToRun', { error: s.reason });
  if (s.state === 'done') return checksWords(s.result);
  return '';
}

/** Where a version's nested versions are found: the document's, the entry's own, BinEye's */
function poolOf(c: ListedChain): ChainDoc[] {
  const byKey = new Map<string, ChainDoc>();
  for (const v of [...useChainsStore.getState().versions, ...c.uses, ...builtInVersions().values()])
    byKey.set(versionKey(v), v);
  return [...byKey.values()];
}

function HintText({ chain }: { chain: ListedChain }) {
  const { t } = useTranslation();
  const tr = t as unknown as Tr;
  const checks = useChainChecks(chain.version, () => poolOf(chain), true);
  const { card } = chain.version;
  const uses = chainUses(chain);
  const state = caseText(tr, chain.lineage);
  const lines = [
    listedOrigin(tr, chain),
    card.description,
    card.detail,
    signatureWords(tr, chain.version),
    [t('tools.bitsmixer.picker.chains.uses', { count: uses }), checksLine(tr, checks)]
      .filter(Boolean)
      .join(' · '),
    state && chain.inDocument.some(v => v.hash !== chain.version.hash)
      ? t('tools.bitsmixer.picker.chains.otherVersion', { words: state })
      : chain.place === 'document'
        ? state
        : null,
    t('tools.bitsmixer.picker.addHint'),
  ].filter(Boolean);
  return <HintOverlay text={lines.join('\n')} placement="right-start" />;
}

/** The hover of the (positioned) entry it's rendered in */
export function ChainEntryHint({ chain }: { chain: ListedChain }) {
  const [open, setOpen] = useState(false);
  const marker = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const element = marker.current?.parentElement;
    if (!element) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const enter = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setOpen(true), HINT_DELAY_MS);
    };
    const leave = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      setOpen(false);
    };
    element.addEventListener('mouseenter', enter);
    element.addEventListener('mouseleave', leave);
    // A press (a click, a drag) closes it: the entry is being added
    element.addEventListener('mousedown', leave);
    return () => {
      leave();
      element.removeEventListener('mouseenter', enter);
      element.removeEventListener('mouseleave', leave);
      element.removeEventListener('mousedown', leave);
    };
  }, []);
  return (
    <>
      <span ref={marker} hidden />
      {open && <HintText chain={chain} />}
    </>
  );
}
