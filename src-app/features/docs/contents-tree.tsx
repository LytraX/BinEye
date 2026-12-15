/** The contents: the sections with their pages, folding, the open page marked */
import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuChevronRight } from 'react-icons/lu';
import { Link } from 'react-router';
import { contents } from 'virtual:bineye-docs';
import type { DocEntry } from '@shared/docs/page';
import { FlexyScrollbar } from '@ui/flexy-scrollbar/flexy-scrollbar';
import { categoryStyle } from './category-style';
import styles from './contents-tree.module.scss';

/** An entry in the tree: its address, or its title under what's above it */
const keyOf = (entry: DocEntry, above: string) => entry.address ?? `${above}/${entry.title}`;

/** The entries over an address, from its section down, without its own */
function pathTo(address: string, entries: readonly DocEntry[], above = ''): string[] | null {
  for (const entry of entries) {
    const key = keyOf(entry, above);
    if (entry.address === address) return entry.entries?.length ? [key] : [];
    const inside = entry.entries && pathTo(address, entry.entries, key);
    if (inside) return [key, ...inside];
  }
  return null;
}

/** What's unfolded: the sections at first, and it stays as it was left while the app runs */
let unfoldedBefore: ReadonlySet<string> = new Set(contents.map(section => keyOf(section, '')));

export function ContentsTree({ address }: { address: string }) {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const path = useMemo(() => pathTo(address, contents) ?? [], [address]);
  const [unfolded, setUnfolded] = useState(unfoldedBefore);
  const [openedFor, setOpenedFor] = useState<string | null>(null);

  // A page opened shows in the contents, whatever was folded over it
  if (openedFor !== address) {
    setOpenedFor(address);
    if (path.some(key => !unfolded.has(key))) setUnfolded(new Set([...unfolded, ...path]));
  }
  useEffect(() => {
    unfoldedBefore = unfolded;
  }, [unfolded]);
  useEffect(() => {
    list.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' });
  }, [address]);

  const toggle = (key: string) => {
    const next = new Set(unfolded);
    if (!next.delete(key)) next.add(key);
    setUnfolded(next);
  };

  return (
    <div className={styles.wrap}>
      <nav ref={list} className={styles.list} aria-label={t('docs.contents')}>
        <Entries
          entries={contents}
          above=""
          level={0}
          address={address}
          unfolded={unfolded}
          onToggle={toggle}
        />
      </nav>
      <FlexyScrollbar
        contentRef={list}
        orientation="vertical"
        size={6}
        overlay
        visibleWhileScrolling
      />
    </div>
  );
}

interface EntriesProps {
  entries: readonly DocEntry[];
  above: string;
  level: number;
  address: string;
  unfolded: ReadonlySet<string>;
  onToggle: (key: string) => void;
}

function Entries({ entries, above, ...rest }: EntriesProps) {
  return (
    <ul>
      {entries.map(entry => {
        const key = keyOf(entry, above);
        return <Entry key={key} entry={entry} id={key} {...rest} />;
      })}
    </ul>
  );
}

function Entry({
  entry: { title, address: to, category, entries },
  id,
  level,
  address,
  unfolded,
  onToggle,
}: Omit<EntriesProps, 'entries' | 'above'> & { entry: DocEntry; id: string }) {
  const { t } = useTranslation();
  const inner = useId();
  const folds = !!entries?.length;
  const open = folds && unfolded.has(id);
  const here = to === address;
  // The open page's title has nowhere to lead: it folds, and the page and the focus stay
  const foldHere = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    onToggle(id);
  };
  return (
    <li>
      <div
        className={cc([styles.row, styles[`level${level}`], !!category && styles.coloured])}
        style={categoryStyle(category)}
      >
        {folds && (
          <button
            type="button"
            className={styles.fold}
            aria-expanded={open}
            aria-controls={open ? inner : undefined}
            aria-label={t(open ? 'docs.foldEntry' : 'docs.unfoldEntry', { title })}
            onClick={() => onToggle(id)}
          >
            <LuChevronRight aria-hidden />
          </button>
        )}
        {to ? (
          <Link
            to={to}
            aria-current={here ? 'page' : undefined}
            onClick={folds && here ? foldHere : undefined}
          >
            {title}
          </Link>
        ) : (
          <span onClick={folds ? () => onToggle(id) : undefined}>{title}</span>
        )}
      </div>
      {open && (
        <div id={inner}>
          <Entries
            entries={entries}
            above={id}
            level={level + 1}
            address={address}
            unfolded={unfolded}
            onToggle={onToggle}
          />
        </div>
      )}
    </li>
  );
}
