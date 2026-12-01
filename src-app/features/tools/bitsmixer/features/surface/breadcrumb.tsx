/**
 * The breadcrumb (bitsmixer-chains.md 5.3): while a chain's definition is open, the sheet tabs'
 * row shows where it is, `Sheet 1 › Strip PEM and decode › Base64 part` (`BreadcrumbParts`, before
 * the document's other sheets, which stay its tabs), each part a button back to that level (Escape
 * outside a field goes up one, bitsmixer-sheet.tsx). The last part has the chain's menu (its `⋯`, or
 * a right-click on it), with the actions for the open chain. Its bar at the row's right end
 * (`BreadcrumbBar`) says what an edit does here:
 * - "Used 3 times in this document: edits change every use", with *Use a copy here*;
 * - "Built in: read-only", with *Use a copy here*, or, inside another built-in chain, "Copy the
 *   outer chain first";
 * - "On its own: test values", with its hint on hover;
 * - opened from an instance that runs per item or repeats, its stepper, "item 1 of 40 ‹ ›" or
 *   "pass 3 of 5 ‹ ›" (`ChainStepper`, bitsmixer-chains.md 3.5): the inner nodes show that item's
 *   or that pass's values;
 * - an edit the definition can't take, in words, beside the level's line. Each refusal flashes
 *   its line once, when it comes; the bar drawn again never flashes.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import {
  LuChevronLeft,
  LuChevronRight,
  LuComponent,
  LuEllipsis,
  LuLock,
  LuInfo,
  LuTriangleAlert,
} from 'react-icons/lu';
import Button from '@mui/joy/Button';
import IconButton from '@mui/joy/IconButton';
import { ContextMenu } from '@ui/menu';
import { chainActions, usePropertiesRequest } from '@/bitsmixer/features/library/chain-menu';
import { useLineage } from '@/bitsmixer/stores/library-store';
import { asTr } from '@/bitsmixer/utils/tr';
import { ChainProperties } from './chain-properties';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { TranslationKey } from '@i18n';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useChainsStore, versionOf } from '@/bitsmixer/stores/chains';
import { copyHere, copyOffered, goTo, useOpenChain, usesOf } from '@/bitsmixer/stores/open-chain';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { setStep, steppedInstance, useChainStep } from '@/bitsmixer/stores/chain-step';
import styles from './breadcrumb.module.scss';

/** A line's flash, from its start: once, for one refusal */
function playFlash(el: HTMLElement): void {
  el.classList.remove(styles.flash);
  void el.offsetWidth;
  el.classList.add(styles.flash);
  el.setAttribute('data-bm-flashing', '');
  el.addEventListener(
    'animationend',
    () => {
      el.classList.remove(styles.flash);
      el.removeAttribute('data-bm-flashing');
    },
    { once: true }
  );
}

function Note({
  tone,
  lineRef,
  children,
}: {
  tone: 'info' | 'locked' | 'refused';
  /** The line a refusal flashes */
  lineRef?: React.Ref<HTMLSpanElement>;
  children: React.ReactNode;
}) {
  const Icon = tone === 'refused' ? LuTriangleAlert : tone === 'locked' ? LuLock : LuInfo;
  return (
    <span
      ref={lineRef}
      className={cc([styles.note, tone === 'refused' && styles.refused])}
      data-bm-breadcrumb-note={tone}
    >
      <Icon className={styles.noteIcon} aria-hidden />
      <span className={styles.noteText}>{children}</span>
      {/* Cut when the row is short: the whole line on hover */}
      {typeof children === 'string' && <HoverHint hint={() => children} placement="bottom" />}
    </span>
  );
}

/** The levels: the tab, then each chain opened, the one shown last */
export function BreadcrumbParts() {
  const { t } = useTranslation();
  const levels = useOpenChain(s => s.levels);
  // The names follow the versions
  useChainsStore(s => s.revision);
  const tabName = useSheetsStore(s => s.tabs.find(tab => tab.id === s.activeId)?.displayName ?? '');
  // The chain's menu (by its `⋯` or a right-click on the last part), then its properties
  const [menuAt, setMenuAt] = useState<HTMLElement | null>(null);
  const [propertiesAt, setPropertiesAt] = useState<HTMLElement | null>(null);
  const lastRef = useRef<HTMLLIElement>(null);
  const level = levels.at(-1);
  const version = level && versionOf(level.chain);
  const lineage = useLineage(version);
  const requested = usePropertiesRequest(s => s.pending);
  useEffect(() => {
    if (!requested || !lastRef.current) return;
    usePropertiesRequest.setState({ pending: false });
    setPropertiesAt(lastRef.current);
  }, [requested]);
  if (!levels.length) return null;
  const parts = [
    { name: tabName, chain: false, colour: undefined as string | undefined },
    ...levels.map(l => {
      const v = versionOf(l.chain);
      return {
        name: v ? chainTitle(v) : l.chain.id,
        chain: true,
        colour: v ? chainColor(v.card) : undefined,
      };
    }),
  ];
  return (
    <nav
      className={styles.root}
      aria-label={t('tools.bitsmixer.chainEdit.breadcrumb')}
      data-bm-breadcrumb
    >
      <ol className={styles.parts}>
        {parts.map((part, k) => {
          const last = k === parts.length - 1;
          return (
            <li
              key={k}
              ref={last ? lastRef : undefined}
              className={styles.partItem}
              onContextMenu={
                last
                  ? e => {
                      e.preventDefault();
                      setMenuAt(lastRef.current);
                    }
                  : undefined
              }
            >
              {k > 0 && <LuChevronRight className={styles.separator} aria-hidden />}
              <Button
                size="sm"
                variant="plain"
                color="neutral"
                className={cc([styles.part, last && styles.current, part.chain && styles.chain])}
                style={
                  part.colour
                    ? ({ '--part-colour': part.colour } as React.CSSProperties)
                    : undefined
                }
                aria-current={last ? 'location' : undefined}
                disabled={last}
                data-bm-breadcrumb-part={k}
                onClick={() => goTo(k)}
                startDecorator={
                  part.chain ? <LuComponent className={styles.mark} aria-hidden /> : undefined
                }
              >
                <span className={styles.name}>{part.name}</span>
                {!last && (
                  <HoverHint
                    hint={() => t('tools.bitsmixer.chainEdit.backTo', { name: part.name })}
                    placement="bottom"
                  />
                )}
              </Button>
              {last && (
                <IconButton
                  size="sm"
                  variant="plain"
                  color="neutral"
                  className={styles.more}
                  aria-label={t('tools.bitsmixer.properties.more')}
                  aria-expanded={!!menuAt}
                  data-bm-breadcrumb-more
                  onClick={e => setMenuAt(e.currentTarget.parentElement)}
                >
                  <LuEllipsis aria-hidden />
                  <HoverHint
                    hint={() => t('tools.bitsmixer.properties.more')}
                    placement="bottom"
                    disabled={!!menuAt || !!propertiesAt}
                  />
                </IconButton>
              )}
            </li>
          );
        })}
      </ol>
      {menuAt && version && (
        <ContextMenu
          open
          anchorEl={menuAt}
          placement="bottom-start"
          onClose={() => setMenuAt(null)}
        >
          {chainActions(asTr(t), {
            place: 'breadcrumb',
            version,
            lineage,
            properties: () => setPropertiesAt(menuAt),
          }).map(({ key, run, ...item }) => (
            <ContextMenu.Item
              key={key}
              {...item}
              onAction={() => {
                setMenuAt(null);
                run();
              }}
            />
          ))}
        </ContextMenu>
      )}
      {propertiesAt && (
        <ChainProperties
          anchorEl={propertiesAt}
          returnFocus={propertiesAt.querySelector<HTMLElement>('[data-bm-breadcrumb-more]')}
          onClose={() => setPropertiesAt(null)}
        />
      )}
    </nav>
  );
}

/**
 * The stepper of the instance opened that runs per item or repeats: "item 1 of 40 ‹ ›", or
 * "pass 3 of 5 ‹ ›". Before the engine has said how many, the count is left out
 */
export function ChainStepper({ kind }: { kind: 'item' | 'pass' }) {
  const { t } = useTranslation();
  const at = useChainStep(s => (kind === 'item' ? s.item : s.pass));
  const of = useChainStep(s => (kind === 'item' ? s.items : s.passes));
  const go = (v: number) => setStep(kind === 'item' ? { item: v } : { pass: v });
  const n = (v: number) => v.toLocaleString('en-US');
  const words =
    of > 0
      ? t(`tools.bitsmixer.chainEdit.step.${kind}Of`, { at: n(at), of: n(of) })
      : t(`tools.bitsmixer.chainEdit.step.${kind}`, { at: n(at) });
  return (
    <span className={styles.stepper} data-bm-chain-stepper={kind}>
      <IconButton
        size="sm"
        variant="plain"
        color="neutral"
        className={styles.stepButton}
        disabled={at <= 1}
        aria-label={t(`tools.bitsmixer.chainEdit.step.${kind}Previous`)}
        data-bm-step="previous"
        onClick={() => go(at - 1)}
      >
        <LuChevronLeft aria-hidden />
      </IconButton>
      <span className={styles.stepText} data-bm-step-at={at}>
        {words}
        <HoverHint
          hint={() => t(`tools.bitsmixer.chainEdit.step.${kind}Hint`)}
          placement="bottom"
        />
      </span>
      <IconButton
        size="sm"
        variant="plain"
        color="neutral"
        className={styles.stepButton}
        disabled={of > 0 && at >= of}
        aria-label={t(`tools.bitsmixer.chainEdit.step.${kind}Next`)}
        data-bm-step="next"
        onClick={() => go(at + 1)}
      >
        <LuChevronRight aria-hidden />
      </IconButton>
    </span>
  );
}

/** What an edit does on the level shown, and a refused edit's words beside it */
export function BreadcrumbBar() {
  const { t } = useTranslation();
  const levels = useOpenChain(s => s.levels);
  const refusal = useOpenChain(s => s.refusal);
  const flash = useOpenChain(s => s.flash);
  useChainsStore(s => s.revision);
  // The sheet above changing (a list wired in, repeat turned on) can start or end a stepper
  useOpenChain(s => s.above);
  useSheetsStore(s => s.activeId);
  // Each refusal flashes its line once, when it comes: the refusal's words, else the level's line.
  // The bar drawn again (a level left and opened, a slow render) flashes nothing
  const lineRef = useRef<HTMLSpanElement>(null);
  const flashed = useRef(flash);
  useEffect(() => {
    if (flash === flashed.current) return;
    flashed.current = flash;
    if (lineRef.current) playFlash(lineRef.current);
  }, [flash]);
  const level = levels[levels.length - 1];
  if (!level) return null;
  const builtIn = isBuiltInChainId(level.chain.id);
  const uses = level.instance ? usesOf(level.chain) : 0;
  const offered = copyOffered();
  const copy = offered ? (
    <Button
      size="sm"
      variant="soft"
      color="neutral"
      className={styles.action}
      data-bm-use-copy
      onClick={() => copyHere()}
    >
      {t('tools.bitsmixer.chainEdit.useCopy')}
    </Button>
  ) : (
    <span className={styles.note} data-bm-copy-outer>
      {t('tools.bitsmixer.chainEdit.copyOuterFirst')}
    </span>
  );
  // The level's own line: what an edit does here, the flash on it when nothing was said
  let line: React.ReactNode = null;
  if (builtIn) {
    line = (
      <>
        <Note tone="locked" lineRef={refusal ? undefined : lineRef}>
          {t('tools.bitsmixer.chainEdit.builtIn')}
        </Note>
        {copy}
      </>
    );
  } else if (uses > 1) {
    line = (
      <>
        <Note tone="info">{t('tools.bitsmixer.chainEdit.used', { count: uses })}</Note>
        {copy}
      </>
    );
  }
  const stepped = level.instance ? steppedInstance() : null;
  return (
    <div className={styles.bar} data-bm-breadcrumb-bar>
      {stepped?.items && <ChainStepper kind="item" />}
      {stepped?.passes && <ChainStepper kind="pass" />}
      {level.notice && <Note tone="info">{level.notice}</Note>}
      {refusal && (
        <Note tone="refused" lineRef={lineRef}>
          {t(refusal.key as TranslationKey, refusal.values)}
        </Note>
      )}
      {!level.instance && (
        <span className={styles.note} data-bm-breadcrumb-note="alone">
          <LuInfo className={styles.noteIcon} aria-hidden />
          {t('tools.bitsmixer.chainEdit.alone')}
          <HoverHint hint={() => t('tools.bitsmixer.chainEdit.aloneHint')} placement="bottom" />
        </span>
      )}
      {line}
    </div>
  );
}
