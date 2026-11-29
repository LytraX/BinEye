/**
 * The breadcrumb (bitsmixer-chains.md 5.3): while a chain's definition is open, the sheet tabs'
 * row shows where it is, `Sheet 1 › Strip PEM and decode › Base64 part`, each part a button back
 * to that level (Escape outside a field goes up one, bitsmixer-sheet.tsx). Its bar on the right
 * says what an edit does here:
 * - "Used 3 times in this document: edits change every use", with *Use a copy here*;
 * - "Built in: read-only", with *Use a copy here*; a refused edit flashes the line once;
 * - "On its own: test values", with its hint on hover;
 * - an edit the definition can't take, in words.
 *
 * The document's other sheets stay in the row after it, in their tabs' look: a click shows one and
 * leaves the definition.
 */
import React from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuChevronRight, LuComponent, LuLock, LuInfo, LuTriangleAlert } from 'react-icons/lu';
import Button from '@mui/joy/Button';
import { HoverHint } from '@ui/controls/hint-tooltip';
import type { TranslationKey } from '@i18n';
import { isBuiltInChainId } from '@shared/format/bitsmixer/schema';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useChainsStore, versionOf } from '@/bitsmixer/stores/chains';
import { goTo, copyHere, useOpenChain, usesOf } from '@/bitsmixer/stores/open-chain';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { chainColor } from '@/bitsmixer/features/nodes/node-look';
import { themeColor } from '@shared/theme/theme';
import { tabColor } from '@ui/sheet-tabs/sheet-tabs';

const ACCENT = themeColor('tools.bitsmixer.sheet.accent');
import styles from './breadcrumb.module.scss';

function Note({
  tone,
  flash,
  children,
}: {
  tone: 'info' | 'locked' | 'refused';
  flash: number;
  children: React.ReactNode;
}) {
  const Icon = tone === 'refused' ? LuTriangleAlert : tone === 'locked' ? LuLock : LuInfo;
  return (
    // A new key on each refusal: its flash runs once more
    <span
      key={flash}
      className={cc([styles.note, flash > 0 && styles.flash, tone === 'refused' && styles.refused])}
      data-bm-breadcrumb-note={tone}
    >
      <Icon className={styles.noteIcon} aria-hidden />
      {children}
    </span>
  );
}

export function Breadcrumb() {
  const { t } = useTranslation();
  const levels = useOpenChain(s => s.levels);
  const refusal = useOpenChain(s => s.refusal);
  const flash = useOpenChain(s => s.flash);
  // The names and the uses follow the versions
  useChainsStore(s => s.revision);
  const tabs = useSheetsStore(s => s.tabs);
  const activeId = useSheetsStore(s => s.activeId);
  const tabName = tabs.find(tab => tab.id === activeId)?.displayName ?? '';
  const others = tabs.filter(tab => tab.id !== activeId);
  const level = levels[levels.length - 1];
  if (!level) return null;
  const shown = versionOf(level.chain);
  const builtIn = isBuiltInChainId(level.chain.id);
  const uses = level.instance ? usesOf(level.chain) : 0;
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
  const copy = (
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
  );

  let note: React.ReactNode = null;
  if (refusal) {
    note = (
      <Note tone="refused" flash={flash}>
        {t(refusal.key as TranslationKey, refusal.values)}
      </Note>
    );
  } else if (builtIn) {
    note = (
      <>
        <Note tone="locked" flash={flash}>
          {t('tools.bitsmixer.chainEdit.builtIn')}
        </Note>
        {copy}
      </>
    );
  } else if (uses > 1) {
    note = (
      <>
        <Note tone="info" flash={flash}>
          {t('tools.bitsmixer.chainEdit.used', { count: uses })}
        </Note>
        {copy}
      </>
    );
  }
  const alone = !level.instance;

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
            <li key={k} className={styles.partItem}>
              {k > 0 && <LuChevronRight className={styles.separator} aria-hidden />}
              <button
                type="button"
                className={cc([styles.part, last && styles.current, part.chain && styles.chain])}
                style={
                  part.colour
                    ? ({ '--part-colour': part.colour } as React.CSSProperties)
                    : undefined
                }
                aria-current={last ? 'location' : undefined}
                disabled={last}
                title={
                  last ? undefined : t('tools.bitsmixer.chainEdit.backTo', { name: part.name })
                }
                data-bm-breadcrumb-part={k}
                onClick={() => goTo(k)}
              >
                {part.chain && <LuComponent className={styles.mark} aria-hidden />}
                <span className={styles.name}>{part.name}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {others.length > 0 && (
        <div className={styles.others}>
          {others.map(tab => (
            <button
              key={tab.id}
              type="button"
              className={styles.otherTab}
              style={{ '--tab-colour': tabColor(ACCENT, false) } as React.CSSProperties}
              data-sheet-tab={tab.id}
              onClick={() => useSheetsStore.getState().select(tab.id)}
            >
              {tab.displayName}
            </button>
          ))}
        </div>
      )}
      <div className={styles.bar} data-bm-breadcrumb-bar>
        {alone && shown && (
          <span className={styles.note} data-bm-breadcrumb-note="alone">
            <LuInfo className={styles.noteIcon} aria-hidden />
            {t('tools.bitsmixer.chainEdit.alone')}
            <HoverHint hint={() => t('tools.bitsmixer.chainEdit.aloneHint')} placement="bottom" />
          </span>
        )}
        {note}
      </div>
    </nav>
  );
}
