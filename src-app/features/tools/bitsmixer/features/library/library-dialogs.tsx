/**
 * The library's dialogs' contents (bitsmixer-chains.md 2.4, 5.2), shown in the app's dialog
 * (`ask`): the update dialog's two columns (this document's version against the source's, only the
 * sections that differ, from the pure comparison of chain-compare.ts), *Add to library*'s list of
 * the chains it writes with their cases, and the failing checks' question.
 */
import { SectionHeading } from '@/bitsmixer/features/surface/section-heading';
import { Fragment, useEffect, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import Checkbox from '@mui/joy/Checkbox';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import type { AddCase } from '@shared/tools/bitsmixer/chain-lineage';
import { promotedDefault, type VersionDiff } from '@shared/tools/bitsmixer/chain-compare';
import type { ChainRef } from '@shared/tools/bitsmixer/chain-edit';
import { Segmented } from '@ui/controls/segmented/segmented';
import { useDialogStore } from '@shared/ui/dialog-system/store';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { checksWords, failedWords, type ChecksResult } from './chain-checks';
import { asTr, type Tr } from '@/bitsmixer/utils/tr';
import { ChainRow, caseText } from './chain-row';
import styles from './library-dialogs.module.scss';

/** The add's cases that write nothing: their line adds the add's result to the case's words */
const RESULTS: ReadonlySet<AddCase> = new Set(['newerInLibrary', 'unreadable', 'same']);

/** An add's case in the list: the case's words, then what the add does when it writes nothing */
export function addCaseLine(t: Tr, addCase: AddCase): string | null {
  const words = caseText(t, addCase);
  if (!words || !RESULTS.has(addCase)) return words;
  return t('tools.bitsmixer.library.add.caseResult', {
    case: words,
    result: t(`tools.bitsmixer.library.add.result.${addCase}`),
  });
}

/** A hash as the dialog names a version: its first 8 hex digits */
export function shortHash(hash: string): string {
  return hash.replace(/^sha256:/, '').slice(0, 8);
}

/**
 * A parameter's or a Chain input's value in words: bytes as hex digits, a typed value (`{ form,
 * value }`) as typed, the rest as written
 */
export function valueText(value: unknown): string {
  if (value === undefined || value === null) return '';
  const spaced = (hex: string) => hex.replace(/(..)(?=.)/g, '$1 ');
  if (typeof value === 'object' && 'hex' in value) return spaced(String(value.hex));
  if (typeof value === 'object' && 'form' in value && 'value' in value) {
    const typed = String(value.value);
    return value.form === 'hex' ? spaced(typed) : typed;
  }
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export interface UpdateDiffProps {
  here: ChainDoc;
  /** Where `here` is, over its column ("This document" when not given) */
  hereTitle?: string;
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
  /**
   * A node of one of the two versions and its port or parameter, in words: the node's title, and
   * the port's label where the words need it
   */
  endOf: (version: ChainDoc, end: { node: string; port: string }, kind: 'port' | 'param') => string;
  /** The source version's checks, run as the dialog opens */
  checks: (signal: AbortSignal) => Promise<ChecksResult>;
}

/** The update dialog's two columns */
export function UpdateDiff(p: UpdateDiffProps) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.library.update';
  const list = (items: string[]) => items.join(t(`${K}.listSeparator`));
  const none = <span className={styles.none}>{t(`${K}.noLine`)}</span>;
  const port = (name: string, type: string) => t(`${K}.port`, { name, type });
  const setting = (field: string, name: string, value: unknown) =>
    t(`${K}.setting`, {
      field: t(`${K}.fields.${field}`),
      name,
      value: valueText(value) || t(`${K}.noLine`),
    });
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
    ...diff.ports.settings.map(x => ({
      key: x.port + x.field,
      left: setting(x.field, x.name, x.from),
      right: setting(x.field, x.name, x.to),
    })),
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
    ...diff.params.targetsChanged.map(x => ({
      key: x.id + '-targets',
      left: t(`${K}.targets`, {
        name: x.name,
        targets: list(x.from.map(y => p.endOf(p.here, { node: y.node, port: y.param }, 'param'))),
      }),
      right: t(`${K}.targets`, {
        name: x.name,
        targets: list(x.to.map(y => p.endOf(p.source, { node: y.node, port: y.param }, 'param'))),
      }),
    })),
  ];
  const inside = [
    diff.inside.changed ? t(`${K}.inside.changed`, { count: diff.inside.changed }) : '',
    diff.inside.added ? t(`${K}.inside.added`, { count: diff.inside.added }) : '',
    diff.inside.removed ? t(`${K}.inside.removed`, { count: diff.inside.removed }) : '',
    diff.constantsChanged ? t(`${K}.constantsChanged`) : '',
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
  const runChecks = p.checks;
  useEffect(() => {
    const controller = new AbortController();
    setChecks(null);
    runChecks(controller.signal).then(
      r => !controller.signal.aborted && setChecks(r),
      (e: unknown) =>
        !controller.signal.aborted &&
        setChecks(
          t(`${K}.checksFailedToRun`, { error: e instanceof Error ? e.message : String(e) })
        )
    );
    return () => controller.abort();
  }, [runChecks, t]);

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
        <span className={styles.columnTitle}>{p.hereTitle ?? t(`${K}.here`)}</span>
        <span className={styles.versionName}>{chainTitle(p.here)}</span>
        <span className={styles.hash}>{shortHash(p.here.hash)}</span>
      </div>
      <div className={styles.columnHead}>
        <span className={styles.columnTitle}>{t(`${K}.source.${p.origin}`)}</span>
        <span className={styles.versionName}>{chainTitle(p.source)}</span>
        <span className={styles.hash}>{shortHash(p.source.hash)}</span>
      </div>
      {(portRows.length > 0 || diff.ports.interfaceChanged) && (
        <SectionHeading fullRow>{t(`${K}.sections.ports`)}</SectionHeading>
      )}
      {diff.ports.interfaceChanged && !diff.ports.added.length && !diff.ports.removed.length && (
        <div className={styles.span}>{t(`${K}.interfaceChanged`)}</div>
      )}
      {rows(portRows)}
      {p.wires.length > 0 && (
        <SectionHeading fullRow data-bm-update-wires={p.wires.length}>
          {t(`${K}.sections.wires`)}
        </SectionHeading>
      )}
      {p.wires.map(w => (
        <div key={w} className={`${styles.span} ${styles.gone}`}>
          {w}
        </div>
      ))}
      {paramRows.length > 0 && <SectionHeading fullRow>{t(`${K}.sections.params`)}</SectionHeading>}
      {rows(paramRows)}
      {p.values.map(v => (
        <div key={v} className={`${styles.span} ${styles.gone}`}>
          {v}
        </div>
      ))}
      {(inside.length > 0 || diff.outputWires.length > 0) && (
        <>
          <SectionHeading fullRow>{t(`${K}.sections.inside`)}</SectionHeading>
          {inside.length > 0 && <div className={styles.span}>{list(inside)}</div>}
          {rows(
            diff.outputWires.map(wire => {
              const bound = (version: ChainDoc, ends: typeof wire.from) =>
                t(`${K}.outputWire`, {
                  name: wire.name,
                  from: list(ends.map(end => p.endOf(version, end, 'port'))) || t(`${K}.noLine`),
                });
              return {
                key: wire.port,
                left: bound(p.here, wire.from),
                right: bound(p.source, wire.to),
              };
            })
          )}
        </>
      )}
      {diff.pairChanged && <SectionHeading fullRow>{t(`${K}.pairChanged`)}</SectionHeading>}
      {diff.chains.length > 0 && (
        <SectionHeading fullRow>{t(`${K}.sections.chains`)}</SectionHeading>
      )}
      {rows(
        diff.chains.map(c => ({
          key: c.node,
          left: nested(c.here),
          right: nested(c.source),
        }))
      )}
      <SectionHeading fullRow>{t(`${K}.sections.checks`)}</SectionHeading>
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
  /** Its card, for the row's mark and colour (its name is `name`) */
  card?: ChainDoc['card'];
  case: AddCase;
  /** The chains that hold it directly, by name (a nested row's) */
  holder?: string;
  /**
   * Its versions that changed separately here, each named by its card's name and short hash, with
   * the chains that hold that version directly
   */
  versions?: readonly { key: string; label: string; case: AddCase; holder?: string }[];
  /**
   * An import's tick: `can` when it would write something; `holds`, the rows of the chains it holds,
   * which go with it while it's ticked
   */
  tick?: { can: boolean; holds: readonly string[] };
}

/** The rows that go with the ones ticked: those ticked and every row a ticked one holds */
export function rowsGoing(rows: readonly AddRow[], ticked: ReadonlySet<string>): Set<string> {
  const going = new Set<string>();
  const byKey = new Map(rows.map(r => [r.key, r]));
  const visit = (key: string) => {
    if (going.has(key)) return;
    going.add(key);
    for (const held of byKey.get(key)?.tick?.holds ?? []) visit(held);
  };
  for (const key of ticked) visit(key);
  return going;
}

/**
 * *Add to library*'s list: each chain it writes, its case, and the choice where both changed. While
 * the dialog's main button runs the checks, the list says so
 */
export function AddList({
  rows,
  intro,
  footer,
  onVersion,
  onChoice,
  onTick,
}: {
  rows: readonly AddRow[];
  /** The line above the rows (an add's own when not given) */
  intro?: string;
  /** A quiet line under the rows (an import's chains that can't be read here) */
  footer?: string;
  onVersion: (row: string, version: string) => void;
  onChoice: (key: string, choice: 'replace' | 'keepBoth') => void;
  /** An import's row ticked or not */
  onTick?: (key: string, on: boolean) => void;
}) {
  const { t } = useTranslation();
  const K = 'tools.bitsmixer.library.add';
  const [versions, setVersions] = useState(new Map<string, string>());
  const [choices, setChoices] = useState(new Map<string, 'replace' | 'keepBoth'>());
  const [ticked, setTicked] = useState(
    () => new Set(rows.flatMap(r => (r.tick?.can ? [r.key] : [])))
  );
  const running = useDialogStore(s => s.isLoading);
  const going = rowsGoing(rows, ticked);
  return (
    <div className={styles.list} data-bm-add-list={rows.length}>
      <span className={styles.intro}>{intro ?? t(`${K}.intro`)}</span>
      {rows.map(r => {
        const key = versions.get(r.key) ?? r.key;
        const chosen = r.versions?.find(v => v.key === key);
        const addCase = chosen?.case ?? r.case;
        const holder = chosen ? chosen.holder : r.holder;
        // Held by a ticked chain: it goes with it, whatever its own tick
        const held = !ticked.has(r.key) && going.has(r.key);
        return (
          <div
            key={r.key}
            className={cc([styles.listRow, r.tick && styles.listRowTicked])}
            data-bm-add-row={addCase}
            data-bm-add-going={r.tick ? going.has(r.key) : undefined}
          >
            {r.tick && (
              <Checkbox
                size="sm"
                className={styles.listTick}
                checked={going.has(r.key)}
                disabled={running || !r.tick.can || held}
                slotProps={{
                  input: { 'aria-label': r.name, 'data-bm-add-tick': r.key } as Record<
                    string,
                    string
                  >,
                }}
                onChange={e => {
                  const on = e.target.checked;
                  setTicked(s => {
                    const next = new Set(s);
                    if (on) next.add(r.key);
                    else next.delete(r.key);
                    return next;
                  });
                  onTick?.(r.key, on);
                }}
              />
            )}
            <ChainRow
              card={r.card ?? { name: r.name }}
              note={
                held
                  ? t('tools.bitsmixer.library.importing.goesWith')
                  : addCaseLine(asTr(t), addCase)
              }
              className={styles.listMain}
            />
            {r.versions && (
              <span className={styles.listVersions} data-bm-add-versions={r.versions.length}>
                <span className={styles.listCase}>{t(`${K}.chooseVersion`)}</span>
                <Segmented
                  label={t(`${K}.chooseVersionLabel`, { name: r.name })}
                  value={key}
                  disabled={running}
                  options={r.versions.map(v => ({ value: v.key, label: v.label }))}
                  onChange={next => {
                    setVersions(m => new Map(m).set(r.key, next));
                    onVersion(r.key, next);
                  }}
                />
              </span>
            )}
            {addCase === 'bothChanged' && (
              <span className={styles.listChoice}>
                <Segmented
                  label={caseText(asTr(t), 'bothChanged') ?? ''}
                  disabled={running}
                  value={choices.get(key) ?? 'replace'}
                  options={[
                    { value: 'replace', label: t(`${K}.replace`) },
                    { value: 'keepBoth', label: t(`${K}.keepBoth`), hint: t(`${K}.keepBothHint`) },
                  ]}
                  onChange={v => {
                    setChoices(m => new Map(m).set(key, v));
                    onChoice(key, v);
                  }}
                />
                {holder && choices.get(key) === 'keepBoth' && (
                  <span className={styles.listCase} data-bm-add-holder>
                    {t(`${K}.holderWillUseCopy`, { name: holder })}
                  </span>
                )}
              </span>
            )}
          </div>
        );
      })}
      {footer && (
        <span className={styles.listFooter} data-bm-add-footer>
          {footer}
        </span>
      )}
      {running && (
        <span className={styles.none} data-bm-add-checks="running">
          {t(`${K}.checksRunning`)}
        </span>
      )}
    </div>
  );
}

/** A single chain's checks while they run: the line, as wide as the list's rows */
export function ChecksRunning() {
  const { t } = useTranslation();
  return (
    <div className={styles.running} data-bm-add-checks="running">
      {t('tools.bitsmixer.library.add.checksRunning')}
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
