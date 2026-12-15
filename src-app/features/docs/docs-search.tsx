/**
 * The documentation's search field, and what it finds in place of what's under it. Up and Down go
 * through the results from the field, Enter opens the marked one, and Escape empties the field,
 * then leaves it.
 */
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import { LuSearch, LuX } from 'react-icons/lu';
import { Link } from 'react-router';
import { categoryStyle } from './category-style';
import { NodeSymbol } from './page-body';
import { searchable, searchDocs, type DocHit } from './search';
import styles from './docs-search.module.scss';

/** The index, read at the first use of any of the fields */
let index: Promise<DocHit[]> | null = null;
function readIndex(): Promise<DocHit[]> {
  index ??= import('virtual:bineye-docs/search').then(
    ({ default: entries }) => searchable(entries),
    (error: unknown) => {
      // The next use asks again
      index = null;
      throw error;
    }
  );
  return index;
}

export interface DocsSearchProps {
  inputRef?: RefObject<HTMLInputElement | null>;
  /** A result chosen: its address */
  onChoose: (address: string) => void;
  /** Escape in an empty field */
  onLeave?: () => void;
  /** The key that leads here, shown in the empty field */
  hint?: string;
  /** In the page's own size, for the first page */
  large?: boolean;
  /** What shows while nothing is searched for */
  children?: ReactNode;
}

export function DocsSearch({
  inputRef,
  onChoose,
  onLeave,
  hint,
  large,
  children,
}: DocsSearchProps) {
  const { t } = useTranslation();
  const ownRef = useRef<HTMLInputElement>(null);
  const input = inputRef ?? ownRef;
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [marked, setMarked] = useState(0);
  const [hits, setHits] = useState<DocHit[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = () => {
    if (hits) return;
    setFailed(false);
    readIndex().then(setHits, (error: unknown) => {
      console.error('the documentation’s search', error);
      setFailed(true);
    });
  };

  const searching = query.trim() !== '';
  const found = useMemo(() => (hits ? searchDocs(hits, query) : []), [hits, query]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [marked, found]);

  const type = (text: string) => {
    load();
    setQuery(text);
    setMarked(0);
  };
  const choose = (address: string) => {
    setQuery('');
    onChoose(address);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    // The keys that end an input method's word are not the field's
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (query) type('');
      else onLeave?.();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (found[marked]) choose(found[marked].address);
    } else if (found.length && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : found.length - 1;
      setMarked((marked + step) % found.length);
    }
  };

  return (
    <>
      <div className={cc([styles.box, large && styles.large])} role="search">
        <LuSearch className={styles.icon} aria-hidden />
        <input
          ref={input}
          value={query}
          placeholder={t('docs.search')}
          aria-label={t('docs.search')}
          role="combobox"
          aria-expanded={searching && found.length > 0}
          aria-controls={`${id}-list`}
          aria-activedescendant={searching && found[marked] ? `${id}-${marked}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          data-docs-search
          onFocus={load}
          onChange={e => type(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {query ? (
          <button
            type="button"
            aria-label={t('docs.clearSearch')}
            onClick={() => {
              type('');
              input.current?.focus();
            }}
          >
            <LuX aria-hidden />
          </button>
        ) : (
          hint && <kbd aria-hidden>{hint}</kbd>
        )}
      </div>
      {!searching && children}
      {searching && failed && (
        <p className={styles.none} role="alert">
          {t('docs.searchFailed')}
        </p>
      )}
      {searching && hits && found.length === 0 && (
        <div className={styles.none} role="status">
          <p>{t('docs.searchEmpty', { query: query.trim() })}</p>
          <p>{t('docs.searchHint')}</p>
        </div>
      )}
      {searching && found.length > 0 && (
        <ul
          ref={list}
          id={`${id}-list`}
          className={styles.results}
          role="listbox"
          aria-label={t('docs.results')}
        >
          {found.map((entry, i) => (
            <li
              key={entry.address}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === marked}
              className={cc([!!entry.category && styles.coloured])}
              style={categoryStyle(entry.category)}
              onPointerMove={() => i !== marked && setMarked(i)}
            >
              <Link
                to={entry.address}
                tabIndex={-1}
                onClick={e => {
                  // With a modifier it's the browser's own: another tab or window
                  if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
                  e.preventDefault();
                  choose(entry.address);
                }}
              >
                <span className={styles.title}>
                  {entry.title}
                  {entry.symbol && (
                    <>
                      {' '}
                      <NodeSymbol>{entry.symbol}</NodeSymbol>
                    </>
                  )}
                </span>
                <span className={styles.place}>{entry.place}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
