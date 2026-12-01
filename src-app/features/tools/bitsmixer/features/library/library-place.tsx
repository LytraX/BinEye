/**
 * The library's place (bitsmixer-chains.md 5.5): a dialog from the picker's *Chains* group (`⋯`,
 * *Library…*). The library's chains in a list (the mark, the name, the category, the
 * description's line) with a search, and for the chain chosen:
 * - *Edit*: into the open document, opened on its own;
 * - *Rename* and the card: the properties' card fields, written as a library change for the same
 *   hash (no new version, no document marked); a change of that chain from another window while
 *   the card is being edited asks before the edit is overwritten;
 * - *Run checks*: the checks' result now, never stored;
 * - *Export…* (it, or the chains ticked), *Remove* (asked; to *Removed*);
 * - *Where it's used*: this document's instances by sheet, each a link that shows it, and the
 *   library's other chains that hold it;
 * - scenario 4: "Uses an older version of ‹inner›" with *Update it to the library's*.
 *
 * *Import…* is at the top, *Removed* (with *Restore*) at the bottom, and on the web a line says the
 * library is kept in the browser. What the actions say (the toolbar's message, under the dialog)
 * shows in it too. A library that can't be read says so with the reason; an
 * unreadable chain file is listed with its warning and the file's words, only *Remove* offered.
 * Changes from another window (the library's `onChange`, through the store) show at once. Built-in
 * chains aren't listed: they're in the picker's categories.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { create } from 'zustand';
import cc from 'classcat';
import i18n from 'i18next';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuSearch, LuX } from 'react-icons/lu';
import { Button, Checkbox, Modal, ModalClose, ModalDialog, Typography } from '@mui/joy';
import type { ChainDoc } from '@shared/format/bitsmixer/schema';
import { canonicalJson } from '@shared/format/bitsmixer/chains';
import { useNodeCanvasEngine } from '@features/node-canvas/engine/engine-context';
import { searchEntries } from '@/bitsmixer/features/picker/picker-search';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { SectionHeading } from '@/bitsmixer/features/surface/section-heading';
import { CardFields } from '@/bitsmixer/features/surface/chain-properties';
import { chainTitle } from '@/bitsmixer/stores/chain-interface';
import { builtInVersions } from '@/bitsmixer/stores/builtin-versions';
import { readLibrary, useLibraryStore } from '@/bitsmixer/stores/library-store';
import { useChainsStore } from '@/bitsmixer/stores/chains';
import { useSheetsStore } from '@/bitsmixer/stores/sheets-store';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { nodeTitle } from '@/bitsmixer/features/nodes/node-look';
import { documentTabs } from '@/bitsmixer/stores/open-chain';
import { getLibrary, type LibraryEntry, type ReadableEntry, type RemovedEntry } from './index';
import { chainActions } from './chain-menu';
import { ChainRow } from './chain-row';
import { checksLine, useChainChecks } from './use-chain-checks';
import { asTr, type Tr } from '@/bitsmixer/utils/tr';
import { failedWords } from './chain-checks';
import { ask } from './ask';
import { exportChains, importChains } from './chain-files';
import { shortHash } from './library-dialogs';
import {
  editChain,
  olderInners,
  removeChain,
  restoreChain,
  showInstance,
  updateInner,
  whereUsed,
  writeCard,
  type UseOnSheet,
} from './library-place-actions';
import pickerStyles from '@/bitsmixer/features/picker/picker.module.scss';
import styles from './library-place.module.scss';

const K = 'tools.bitsmixer.library.place';

/** Whether the library's place is open */
export const useLibraryPlace = create<{ open: boolean }>()(() => ({ open: false }));

export function openLibraryPlace(): void {
  useLibraryPlace.setState({ open: true });
  void readLibrary(getLibrary());
}

function closeLibraryPlace(): void {
  useLibraryPlace.setState({ open: false });
}

/** The words of an unreadable file */
function unreadableWords(t: Tr, e: Extract<LibraryEntry, { ok: false }>): string {
  return t(e.reason.key, e.reason.values);
}

/** A date and time in the user's language */
function when(ms: number, language: string): string {
  return new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(ms)
  );
}

/** The chain's own part: its actions, the card, its checks, where it's used */
function Detail({
  entry,
  readable,
  onShow,
  onFocus,
  onEditing,
  onLeave,
}: {
  entry: ReadableEntry;
  readable: readonly ReadableEntry[];
  onShow: (use: UseOnSheet) => void;
  onFocus: (id: string) => void;
  /** The card's draft has changes (the chain's name), or not (null) */
  onEditing: (name: string | null) => void;
  /** Whether the place may leave this chain (a draft with changes asks first) */
  onLeave: () => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<ChainDoc['card'] | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  // The entry as it was when the card's edit began: the write meets another window's change
  // meanwhile, and asks there
  const editedFrom = useRef<ReadableEntry | null>(null);
  const pool = useCallback(() => [...entry.uses, ...builtInVersions().values()], [entry]);
  const checks = useChainChecks(entry.chain, pool, checking);
  useChainsStore(s => s.revision);
  useSheetsStore(s => s.tabs);
  const name = chainTitle(entry.chain);
  const used = whereUsed(entry.id, readable);
  const older = olderInners(entry, readable);
  const changed =
    !!draft && canonicalJson(draft) !== canonicalJson((editedFrom.current ?? entry).chain.card);
  useEffect(() => {
    onEditing(changed ? name : null);
  }, [changed, name, onEditing]);
  useEffect(() => () => onEditing(null), [onEditing]);

  useEffect(() => {
    setChecking(false);
  }, [entry.id, entry.chain.hash]);

  const tabsUses = new Map<string, UseOnSheet[]>();
  for (const u of used.sheets) tabsUses.set(u.place, [...(tabsUses.get(u.place) ?? []), u]);
  const nodeName = (u: UseOnSheet) =>
    nodeTitle(
      documentTabs()
        .find(x => x.id === u.tab)
        ?.nodes.find(n => n.id === u.node)
    ) || u.node;
  return (
    <div className={styles.detail} data-bm-library-detail={entry.id}>
      <div className={styles.detailHead}>
        <ChainRow card={{ ...entry.chain.card, name }} description strong />
        <span className={styles.hash}>{shortHash(entry.chain.hash)}</span>
      </div>
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="solid"
          data-bm-library-action="edit"
          onClick={() =>
            void onLeave().then(go => {
              if (go && editChain(entry)) closeLibraryPlace();
            })
          }
        >
          {t(`${K}.edit`)}
        </Button>
        <Button
          size="sm"
          variant="outlined"
          color="neutral"
          data-bm-library-action="checks"
          loading={checks.state === 'running'}
          onClick={() => {
            setChecking(false);
            requestAnimationFrame(() => setChecking(true));
          }}
        >
          {t(`${K}.runChecks`)}
        </Button>
        {chainActions(asTr(t), {
          place: 'library',
          version: entry.chain,
          uses: entry.uses,
          editing: !!draft,
          rename: () => {
            editedFrom.current = entry;
            setDraft(entry.chain.card);
          },
          remove: () => void removeChain(entry.id, name, entry.revision),
          beforeDuplicate: run =>
            void onLeave().then(go => {
              if (go && run()) closeLibraryPlace();
            }),
        }).map(({ key, label, disabled, detail, run }) => (
          <span key={key} className={styles.action}>
            <Button
              size="sm"
              variant={key === 'remove' ? 'plain' : 'outlined'}
              color={key === 'remove' ? 'danger' : 'neutral'}
              data-bm-library-action={key}
              disabled={disabled}
              aria-description={detail}
              onClick={run}
            >
              {label}
            </Button>
            {detail && <HoverHint hint={() => detail} />}
          </span>
        ))}
      </div>
      {draft && (
        <div className={styles.card} data-bm-library-card>
          <CardFields card={draft} readOnly={false} onChange={setDraft} />
          <div className={styles.cardButtons}>
            <Button
              size="sm"
              data-bm-library-card-save
              loading={saving}
              onClick={() => {
                const card = draft;
                setSaving(true);
                void writeCard(editedFrom.current ?? entry, card)
                  .then(done => {
                    // Written, or the other window's card taken: the draft goes; else it stays
                    if (done === 'kept') return;
                    setDraft(null);
                    editedFrom.current = null;
                  })
                  .finally(() => setSaving(false));
              }}
            >
              {t(`${K}.save`)}
            </Button>
            <Button
              size="sm"
              variant="outlined"
              color="neutral"
              data-bm-library-card-cancel
              onClick={() => {
                setDraft(null);
                editedFrom.current = null;
              }}
            >
              {t(`${K}.cancel`)}
            </Button>
          </div>
        </div>
      )}
      {checks.state !== 'idle' && (
        <div className={styles.checks} data-bm-library-checks={checks.state}>
          {checksLine(asTr(t), checks)}
          {checks.state === 'done' && checks.result.failing.length > 0 && (
            <ul className={styles.lines}>
              {checks.result.failing.map(f => (
                <li key={`${f.check}:${f.line}`}>{failedWords(f)}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {older.map(o => (
        <div key={o.inner.id} className={styles.older} data-bm-library-older={o.inner.id}>
          <span>{t(`${K}.olderInner`, { name: chainTitle(o.inner.chain) })}</span>
          <Button
            size="sm"
            variant="outlined"
            color="neutral"
            data-bm-library-action="update-inner"
            onClick={() => void updateInner(entry, o)}
          >
            {t(`${K}.updateInner`)}
          </Button>
        </div>
      ))}
      <SectionHeading>{t(`${K}.whereUsed`)}</SectionHeading>
      <div className={styles.used} data-bm-library-used>
        <span className={styles.usedHead}>{t(`${K}.inDocument`)}</span>
        {tabsUses.size === 0 && <span className={styles.none}>{t(`${K}.noUses`)}</span>}
        {[...tabsUses].map(([place, uses]) => (
          <span key={place} className={styles.usedSheet}>
            <span className={styles.usedPlace}>{place}</span>
            {uses.map(u => (
              <button
                key={u.node}
                type="button"
                className={styles.link}
                data-bm-library-use={`${u.tab}/${u.node}`}
                onClick={() => onShow(u)}
              >
                {nodeName(u)}
              </button>
            ))}
          </span>
        ))}
        <span className={styles.usedHead}>{t(`${K}.inLibrary`)}</span>
        {used.library.length === 0 && <span className={styles.none}>{t(`${K}.noUses`)}</span>}
        {used.library.map(e => (
          <button
            key={e.id}
            type="button"
            className={styles.link}
            data-bm-library-holder={e.id}
            onClick={() => onFocus(e.id)}
          >
            {chainTitle(e.chain)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** *Removed*: the removed chains with when, each with *Restore* */
function Removed({ revision }: { revision: unknown }) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [removed, setRemoved] = useState<RemovedEntry[] | null>(null);
  useEffect(() => {
    if (!open) return;
    let live = true;
    getLibrary()
      .listRemoved()
      .then(
        list => live && setRemoved(list),
        () => live && setRemoved([])
      );
    return () => {
      live = false;
    };
  }, [open, revision]);
  return (
    <div className={styles.removed} data-bm-library-removed={removed?.length ?? ''}>
      <button
        type="button"
        className={styles.removedToggle}
        aria-expanded={open}
        data-bm-library-removed-toggle
        onClick={() => setOpen(o => !o)}
      >
        {t(`${K}.removedTitle`)}
        <LuChevronDown
          className={cc([styles.chevron, !open && styles.chevronFolded])}
          aria-hidden
        />
      </button>
      {open && (
        <div className={styles.removedList}>
          {removed?.length === 0 && <span className={styles.none}>{t(`${K}.removedNone`)}</span>}
          {removed?.map(r => {
            const card = r.entry.ok ? r.entry.chain.card : { name: r.id };
            return (
              <div key={r.name} className={styles.removedRow} data-bm-library-removed-row={r.id}>
                <ChainRow
                  card={card}
                  note={t(`${K}.removedWhen`, {
                    when: when(r.removedAt, i18n.language),
                    gone: when(r.deleteAt, i18n.language),
                  })}
                />
                <Button
                  size="sm"
                  variant="outlined"
                  color="neutral"
                  data-bm-library-restore={r.id}
                  onClick={() => void restoreChain(r.name, card.name)}
                >
                  {t(`${K}.restore`)}
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function LibraryPlace() {
  const { t } = useTranslation();
  const open = useLibraryPlace(s => s.open);
  const engine = useNodeCanvasEngine();
  const entries = useLibraryStore(s => s.entries);
  const failed = useLibraryStore(s => s.failed);
  // What the library's actions say (the toolbar's message, under this dialog): shown here too
  const message = useDocStore(s => s.message);
  const [shownFrom, setShownFrom] = useState<typeof message>(null);
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState<string | null>(null);
  // The chain whose card draft has changes, by name: it stays shown until they're saved or dropped
  const [editing, setEditing] = useState<string | null>(null);
  /**
   * The chain shown left (another chain, the place closed, a link, *Edit*): a card draft with
   * changes is dropped only when the user says so. True to go on
   */
  const leave = useCallback(async () => {
    if (!editing) return true;
    const discard = await ask({
      title: i18n.t(`${K}.discardTitle`, { name: editing }),
      content: i18n.t(`${K}.discardQuestion`),
      icon: 'warning',
      buttons: [{ label: i18n.t(`${K}.discard`), value: true, color: 'danger' }],
      cancel: i18n.t(`${K}.keepEditing`),
    });
    return !!discard;
  }, [editing]);
  const choose = useCallback(
    async (id: string) => {
      if (id === focused) return;
      if (await leave()) setFocused(id);
    },
    [focused, leave]
  );
  const close = () => void leave().then(go => go && closeLibraryPlace());
  const [ticked, setTicked] = useState(new Set<string>());
  const readable = useMemo(() => (entries ?? []).flatMap(e => (e.ok ? [e] : [])), [entries]);
  const rows = useMemo(() => {
    const listed = (entries ?? []).map(e => ({
      entry: e,
      key: e.id,
      title: e.ok ? chainTitle(e.chain) : e.id,
      aliases: e.ok ? (e.chain.card.aliases ?? []) : [],
      description: e.ok ? (e.chain.card.description ?? '') : '',
    }));
    listed.sort((a, b) => a.title.localeCompare(b.title));
    return searchEntries(listed, query);
  }, [entries, query]);
  const host = getLibrary().host;
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setTicked(new Set());
    // A message from before the dialog opened isn't its own
    setShownFrom(useDocStore.getState().message);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    // The chain shown is one the list shows: a search that hides it shows its first match, unless
    // its card has changes not saved (they're never dropped without asking)
    if (focused && rows.some(r => r.entry.id === focused)) return;
    if (editing && entries?.some(e => e.id === focused)) return;
    setFocused(rows[0]?.entry.id ?? null);
  }, [open, entries, rows, focused, editing]);
  const current = entries?.find(e => e.id === focused) ?? null;
  // A link to an instance: its sheet shown, the node selected and centred, the dialog closed
  const show = async (use: UseOnSheet) => {
    if (!(await leave())) return;
    closeLibraryPlace();
    showInstance(use);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const rect = engine.getNodeRect(use.node);
        const box = engine.getContainer()?.getBoundingClientRect();
        if (!rect || !box) return;
        const { zoom } = engine.getViewport();
        engine.setViewport({
          x: box.width / 2 - (rect.x + rect.width / 2) * zoom,
          y: box.height / 2 - (rect.y + rect.height / 2) * zoom,
          zoom,
        });
      })
    );
  };
  const exported = readable.filter(e => ticked.has(e.id));
  return (
    <Modal open={open} onClose={close}>
      <ModalDialog
        className={styles.dialog}
        aria-labelledby="bm-library-title"
        data-bm-library-place
        sx={theme => ({
          [theme.breakpoints.only('xs')]: {
            top: 'unset',
            bottom: 0,
            left: 0,
            right: 0,
            borderRadius: 0,
            transform: 'none',
            maxWidth: 'unset',
            maxHeight: '100dvh',
            overflowY: 'auto',
          },
        })}
      >
        <ModalClose />
        <Typography id="bm-library-title" level="h2">
          {t(`${K}.title`)}
        </Typography>
        <div className={styles.top}>
          <div className={pickerStyles.searchBox}>
            <LuSearch className={pickerStyles.searchIcon} aria-hidden />
            <input
              className={cc([pickerStyles.searchInput, query && pickerStyles.withClear])}
              value={query}
              placeholder={t(`${K}.search`)}
              aria-label={t(`${K}.search`)}
              spellCheck={false}
              data-bm-library-search
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Escape' && query) {
                  e.stopPropagation();
                  setQuery('');
                }
              }}
            />
            {query && (
              <button
                type="button"
                className={pickerStyles.clear}
                aria-label={t('tools.bitsmixer.picker.clear')}
                onClick={() => setQuery('')}
              >
                <LuX />
              </button>
            )}
          </div>
          <Button
            size="sm"
            variant="outlined"
            color="neutral"
            data-bm-library-import
            onClick={() => void importChains()}
          >
            {t(`${K}.import`)}
          </Button>
          <Button
            size="sm"
            variant="outlined"
            color="neutral"
            disabled={!exported.length}
            data-bm-library-export-ticked={exported.length}
            onClick={() =>
              void exportChains(
                exported.map(e => e.chain),
                exported.flatMap(e => e.uses)
              )
            }
          >
            {t(`${K}.exportTicked`, { count: exported.length })}
          </Button>
        </div>
        {failed !== null ? (
          <div className={styles.failed} data-bm-library-failed>
            {t('tools.bitsmixer.library.readFailed', { reason: failed })}
          </div>
        ) : (
          <div className={styles.body}>
            <div className={styles.list} role="list" data-bm-library-list={rows.length}>
              {entries !== null && entries.length === 0 && (
                <span className={styles.none}>{t(`${K}.empty`)}</span>
              )}
              {entries !== null && entries.length > 0 && rows.length === 0 && (
                <span className={styles.none}>
                  {t('tools.bitsmixer.picker.noMatch', { query })}
                </span>
              )}
              {rows.map(({ entry: e, title }) => (
                <div
                  key={e.id}
                  role="listitem"
                  tabIndex={0}
                  className={cc([styles.row, focused === e.id && styles.rowOn])}
                  data-bm-library-row={e.id}
                  onClick={() => void choose(e.id)}
                  onKeyDown={ev => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      void choose(e.id);
                    }
                  }}
                >
                  <Checkbox
                    size="sm"
                    checked={ticked.has(e.id)}
                    disabled={!e.ok}
                    slotProps={{
                      input: { 'aria-label': title, 'data-bm-library-tick': e.id } as Record<
                        string,
                        string
                      >,
                    }}
                    onClick={ev => ev.stopPropagation()}
                    onChange={ev => {
                      const on = ev.target.checked;
                      setTicked(s => {
                        const next = new Set(s);
                        if (on) next.add(e.id);
                        else next.delete(e.id);
                        return next;
                      });
                    }}
                  />
                  {e.ok ? (
                    <ChainRow
                      card={{ ...e.chain.card, name: title }}
                      category={
                        e.chain.card.category
                          ? t(`tools.bitsmixer.picker.categories.${e.chain.card.category}`)
                          : null
                      }
                      description
                      note={
                        olderInners(e, readable)
                          .map(o => t(`${K}.olderInner`, { name: chainTitle(o.inner.chain) }))
                          .join(' · ') || null
                      }
                    />
                  ) : (
                    <ChainRow card={{ name: e.id }} note={unreadableWords(t, e)} warning />
                  )}
                </div>
              ))}
            </div>
            <div className={styles.side}>
              {current?.ok && (
                <Detail
                  key={current.id}
                  entry={current}
                  readable={readable}
                  onShow={use => void show(use)}
                  onFocus={id => void choose(id)}
                  onLeave={leave}
                  onEditing={setEditing}
                />
              )}
              {current && !current.ok && (
                <div className={styles.detail} data-bm-library-detail={current.id}>
                  <ChainRow
                    card={{ name: current.id }}
                    note={unreadableWords(t, current)}
                    warning
                  />
                  <div className={styles.actions}>
                    <Button
                      size="sm"
                      variant="plain"
                      color="danger"
                      data-bm-library-action="remove"
                      onClick={() =>
                        void removeChain(current.id, current.id, current.revision ?? null)
                      }
                    >
                      {t(`${K}.remove`)}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        {message && message !== shownFrom && (
          <div
            className={cc([styles.message, message.kind === 'error' && styles.messageError])}
            data-bm-library-message={message.kind}
            role="status"
          >
            {message.text}
          </div>
        )}
        <Removed revision={entries} />
        {host === 'web' && (
          <div className={styles.webLine} data-bm-library-web-line>
            {t(`${K}.webLine`)}
          </div>
        )}
      </ModalDialog>
    </Modal>
  );
}
