/**
 * A chain entry's hover in the picker (bitsmixer-chains.md 5.1): where it comes from first ("Built
 * in", "In the library", "In this document only"), then its description and longer text, its
 * signature, and "3 uses in this document · 4 of 4 checks passed", or what the document's version
 * is against its source ("A newer version is in the library"). The checks run when the hover opens
 * (chain-checks.ts, never stored); while they run, the line says so.
 */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HintOverlay, useHoverOpen } from '@ui/controls/hint-tooltip';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { portsOf } from '@shared/tools/bitsmixer/chain-compare';
import { versionKey } from '@shared/tools/bitsmixer/chain-edit';
import type { ListedChain } from '@/bitsmixer/stores/chain-list';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { usesOf } from '@/bitsmixer/stores/open-chain';
import { builtInVersions } from '@/bitsmixer/stores/builtin-versions';
import { chainPortLabel } from '@shared/tools/bitsmixer/chain-texts';
import { lineageText, originText } from '@/bitsmixer/features/library/chain-row';
import { caseHasMark } from '@shared/tools/bitsmixer/chain-lineage';
import { checksLine, useChainChecks } from '@/bitsmixer/features/library/use-chain-checks';
import { asTr, type Tr } from '@shared/tools/bitsmixer/tr';

/** Where a listed chain comes from, in words: one listed by the document says its copy's case */
export function listedOrigin(t: Tr, c: ListedChain): string {
  return originText(
    t,
    c.origin,
    c.place === 'document' && c.origin === 'builtIn' ? 'notShipped' : null
  );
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

/** Where a version's nested versions are found: the document's, the entry's own, BinEye's */
function poolOf(c: ListedChain): ChainDoc[] {
  const byKey = new Map<string, ChainDoc>();
  for (const v of [...useChainsStore.getState().versions, ...c.uses, ...builtInVersions().values()])
    byKey.set(versionKey(v), v);
  return [...byKey.values()];
}

/** The checks start once the hover has shown this long: a pass of the pointer down the list runs none */
const CHECKS_AFTER_MS = 300;

function HintText({ chain }: { chain: ListedChain }) {
  const { t } = useTranslation();
  const tr = asTr(t);

  const [armed, setArmed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setArmed(true), CHECKS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  const checks = useChainChecks(chain.version, () => poolOf(chain), armed);
  const { card } = chain.version;
  const uses = chainUses(chain);
  const state = lineageText(tr, chain.lineage);
  // The document's version against the library's: when it holds another, or a mark of its own
  const marked =
    !!chain.lineage && (caseHasMark(chain.lineage.case) || chain.lineage.case === 'kept');
  const origin = listedOrigin(tr, chain);
  const lines = [
    signatureWords(tr, chain.version),
    [t('tools.bitsmixer.picker.chains.uses', { count: uses }), checksLine(tr, checks)]
      .filter(Boolean)
      .join(' · '),
    state && chain.inDocument.some(v => v.hash !== chain.version.hash)
      ? t('tools.bitsmixer.picker.chains.otherVersion', { words: state })
      : chain.place === 'document' && marked
        ? state
        : null,
  ].filter(Boolean);
  return (
    <HintOverlay
      kind="both"
      stateText={[origin, ...lines].filter(Boolean).join('\n')}
      text={[origin, card.description, card.detail, ...lines, t('ui.opsSidebar.addHint')]
        .filter(Boolean)
        .join('\n')}
      placement="right-start"
    />
  );
}

/** The hover of the (positioned) entry it's rendered in: on the pointer, and on the entry's focus */
export function ChainEntryHint({
  chain,
  hidden = false,
}: {
  chain: ListedChain;
  /** Kept closed (the entry's menu is open over it) */
  hidden?: boolean;
}) {
  const marker = useRef<HTMLSpanElement | null>(null);
  // A press (a click, a drag) closes it: the entry is being added
  const open = useHoverOpen(marker, { kind: 'state', focus: true, closeOnPress: true });
  return (
    <>
      <span ref={marker} hidden />
      {open && !hidden && <HintText chain={chain} />}
    </>
  );
}
