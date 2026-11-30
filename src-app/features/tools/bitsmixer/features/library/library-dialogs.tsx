/**
 * The library's dialogs' contents (bitsmixer-chains.md 2.4, 5.2), shown in the app's dialog
 * (`ask`): the update dialog's two columns (this document's version against the source's, only the
 * sections that differ, from the pure comparison of chain-compare.ts), *Add to library*'s list of
 * the chains it writes with their cases, and the failing checks' question.
 */
import { Fragment, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { AddCase } from '@shared/tools/bitsmixer/chain-lineage';
import { promotedDefault, type VersionDiff } from '@shared/tools/bitsmixer/chain-compare';
import type { ChainRef } from '@shared/tools/bitsmixer/chain-edit';
import { Segmented } from '@ui/controls/segmented/segmented';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { checksWords, failedWords, type ChecksResult } from './chain-checks';
import styles from './library-dialogs.module.scss';

/** A hash as the dialog names a version: its first 8 hex digits */
export function shortHash(hash: string): string {
  return hash.replace(/^sha256:/, '').slice(0, 8);
}

/** A parameter's value in words: bytes as hex digits, the rest as written */
export function valueText(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'object' && 'hex' in value)
    return String((value as { hex: string }).hex).replace(/(..)(?=.)/g, '$1 ');
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export interface UpdateDiffProps {
  here: ChainDoc;
  source: ChainDoc;
  origin: 'library' | 'builtIn';
  diff: VersionDiff;
  /** Each wire that would drop, in words */
  wires: readonly string[];
  /** Each value set here on a removed parameter, in words */
  values: readonly string[];
  /** Neither came from the other */
  bothChanged: boolean;
  /** A nested chain's name, by the version it names */
  nameOf: (ref: ChainRef) => string;
  /** The source version's checks, run as the dialog opens */
  checks: () => Promise<ChecksResult>;
}

/** The update dialog's two columns */
export function UpdateDiff(p: UpdateDiffProps) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.library.update';
  const none = <span className={styles.none}>{t(`${K}.noLine`)}</span>;
  const port = (name: string, type: string) => (
    <>
      {name} <span className={styles.type}>· {type}</span>
    </>
  );
  const { diff } = p;
  const portRows = [
    ...diff.ports.removed.map(x => ({
      key: x.port,
      left: <span className={styles.gone}>{port(x.name, x.type)}</span>,
      right: none,
    })),
    ...diff.ports.added.map(x => ({
      key: x.port,
      left: none,
      right: <span className={styles.added}>{port(x.name, x.type)}</span>,
    })),
    ...[...new Set([...diff.ports.renamed, ...diff.ports.retyped].map(x => x.port))].map(id => {
      const renamed = diff.ports.renamed.find(x => x.port === id);
      const retyped = diff.ports.retyped.find(x => x.port === id);
      const was = p.here.sheet.nodes.find(n => (n as { port?: string }).port === id) as
        | { name: string; valueType: string }
        | undefined;
      const now = p.source.sheet.nodes.find(n => (n as { port?: string }).port === id) as
        | { name: string; valueType: string }
        | undefined;
      return {
        key: id,
        left: port(renamed?.from ?? was?.name ?? id, retyped?.from ?? was?.valueType ?? ''),
        right: port(renamed?.to ?? now?.name ?? id, retyped?.to ?? now?.valueType ?? ''),
      };
    }),
  ];
  const param = (doc: ChainDoc, id: string, name: string) => {
    const v = valueText(promotedDefault(doc, id));
    return v ? t(`${K}.paramDefault`, { name, value: v }) : name;
  };
  const paramRows = [
    ...diff.params.removed.map(x => ({
      key: x.id,
      left: <span className={styles.gone}>{param(p.here, x.id, x.name)}</span>,
      right: none,
    })),
    ...diff.params.added.map(x => ({
      key: x.id,
      left: none,
      right: <span className={styles.added}>{param(p.source, x.id, x.name)}</span>,
    })),
    ...diff.params.defaultChanged.map(x => ({
      key: x.id,
      left: param(p.here, x.id, x.name),
      right: param(p.source, x.id, x.name),
    })),
  ];
  const inside = [
    diff.inside.changed ? t(`${K}.inside.changed`, { count: diff.inside.changed }) : '',
    diff.inside.added ? t(`${K}.inside.added`, { count: diff.inside.added }) : '',
    diff.inside.removed ? t(`${K}.inside.removed`, { count: diff.inside.removed }) : '',
  ].filter(Boolean);
  const nested = (ref: ChainRef | undefined) =>
    ref ? (
      <>
        {p.nameOf(ref)} <span className={styles.hash}>{shortHash(ref.hash)}</span>
      </>
    ) : (
      none
    );

  const [checks, setChecks] = useState<ChecksResult | string | null>(null);
  useEffect(() => {
    let gone = false;
    p.checks().then(
      r => !gone && setChecks(r),
      (e: unknown) =>
        !gone &&
        setChecks(
          t(`${K}.checksFailedToRun`, { error: e instanceof Error ? e.message : String(e) })
        )
    );
    return () => {
      gone = true;
    };
    // Once, as the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = (list: { key: string; left: React.ReactNode; right: React.ReactNode }[]) =>
    list.map(r => (
      <Fragment key={r.key}>
        <div className={styles.cell}>{r.left}</div>
        <div className={styles.cell}>{r.right}</div>
      </Fragment>
    ));

  return (
    <div className={styles.diff} data-bm-update-dialog>
      <div className={styles.columnHead}>
        <span className={styles.columnTitle}>{t(`${K}.here`)}</span>
        <span className={styles.versionName}>{chainTitle(p.here)}</span>
        <span className={styles.hash}>{shortHash(p.here.hash)}</span>
      </div>
      <div className={styles.columnHead}>
        <span className={styles.columnTitle}>{t(`${K}.source.${p.origin}`)}</span>
        <span className={styles.versionName}>{chainTitle(p.source)}</span>
        <span className={styles.hash}>{shortHash(p.source.hash)}</span>
      </div>
      {portRows.length > 0 && <div className={styles.section}>{t(`${K}.sections.ports`)}</div>}
      {rows(portRows)}
      {p.wires.length > 0 && (
        <div className={styles.section} data-bm-update-wires={p.wires.length}>
          {t(`${K}.sections.wires`)}
        </div>
      )}
      {p.wires.map(w => (
        <div key={w} className={`${styles.span} ${styles.gone}`}>
          {w}
        </div>
      ))}
      {paramRows.length > 0 && <div className={styles.section}>{t(`${K}.sections.params`)}</div>}
      {rows(paramRows)}
      {p.values.map(v => (
        <div key={v} className={`${styles.span} ${styles.gone}`}>
          {v}
        </div>
      ))}
      {inside.length > 0 && (
        <>
          <div className={styles.section}>{t(`${K}.sections.inside`)}</div>
          <div className={styles.span}>{inside.join(', ')}</div>
        </>
      )}
      {diff.chains.length > 0 && <div className={styles.section}>{t(`${K}.sections.chains`)}</div>}
      {rows(
        diff.chains.map(c => ({
          key: c.node,
          left: nested(c.here),
          right: nested(c.source),
        }))
      )}
      <div className={styles.section}>{t(`${K}.sections.checks`)}</div>
      <div className={styles.cell} />
      <div className={styles.cell} data-bm-update-checks={checks === null ? 'running' : 'done'}>
        {checks === null ? (
          <span className={styles.none}>{t(`${K}.checksRunning`)}</span>
        ) : typeof checks === 'string' ? (
          <span className={styles.gone}>{checks}</span>
        ) : (
          <>
            <span className={checks.failing.length ? styles.gone : undefined}>
              {checksWords(checks)}
            </span>
            {checks.failing.length > 0 && (
              <ul className={styles.lines}>
                {checks.failing.map(f => (
                  <li key={`${f.check}:${f.line}`}>{failedWords(f)}</li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {p.bothChanged && <div className={styles.note}>{t(`${K}.bothNote`)}</div>}
    </div>
  );
}

export interface AddRow {
  key: string;
  name: string;
  case: AddCase;
  choice?: 'replace' | 'keepBoth';
}

/** *Add to library*'s list: each chain it writes, its case, and the choice where both changed */
export function AddList({
  rows,
  onChoice,
}: {
  rows: readonly AddRow[];
  onChoice: (key: string, choice: 'replace' | 'keepBoth') => void;
}) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.library.add';
  const [choices, setChoices] = useState(
    () => new Map(rows.flatMap(r => (r.choice ? [[r.key, r.choice] as const] : [])))
  );
  return (
    <div className={styles.list} data-bm-add-list={rows.length}>
      <span className={styles.intro}>{t(`${K}.intro`)}</span>
      {rows.map(r => (
        <div key={r.key} className={styles.listRow} data-bm-add-row={r.case}>
          <span className={styles.listName}>{r.name}</span>
          <span className={styles.listCase}>{t(`${K}.case.${r.case}`)}</span>
          {r.case === 'bothChanged' && (
            <span className={styles.listChoice}>
              <Segmented
                label={t(`${K}.case.bothChanged`)}
                value={choices.get(r.key) ?? 'replace'}
                options={[
                  { value: 'replace', label: t(`${K}.replace`) },
                  { value: 'keepBoth', label: t(`${K}.keepBoth`), hint: t(`${K}.keepBothHint`) },
                ]}
                onChange={v => {
                  setChoices(m => new Map(m).set(r.key, v));
                  onChoice(r.key, v);
                }}
              />
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** The failing checks' question: the line, and each failing check */
export function ChecksFailing({ question, lines }: { question: string; lines: readonly string[] }) {
  return (
    <div className={styles.list} data-bm-checks-failing={lines.length}>
      <span>{question}</span>
      <ul className={styles.lines}>
        {lines.map(l => (
          <li key={l}>{l}</li>
        ))}
      </ul>
    </div>
  );
}
