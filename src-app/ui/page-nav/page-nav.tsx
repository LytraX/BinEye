/**
 * The headings of a long page beside it: a press jumps to one, and the one being read is marked.
 * A heading's own headings show while it's the one read. The page scrolls in the element marked
 * `data-page-scroller`, and the headings are found in it by their `id`.
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import { currentHeading, type NavHeading } from './current-heading';
import styles from './page-nav.module.scss';

interface PageNavProps {
  label: string;
  headings: NavHeading[];
  /** A heading jumped to by a press: for a page whose address names it */
  onJump?: (id: string) => void;
}

export function PageNav({ label, headings, onJump }: PageNavProps) {
  const nav = useRef<HTMLElement>(null);
  const scroller = () => nav.current?.closest<HTMLElement>('[data-page-scroller]') ?? null;
  const [current, setCurrent] = useState(headings[0]?.id ?? '');
  // The heading pressed, while the page stays where that put it: near the page's end it can't
  // reach the top, and the one above it would be marked
  const pressed = useRef<{ id: string; at: number } | null>(null);

  useEffect(() => {
    const page = scroller();
    if (!page) return;
    const follow = () => {
      if (pressed.current && Math.abs(pressed.current.at - page.scrollTop) < 2) return;
      pressed.current = null;
      setCurrent(currentHeading(page, headings));
    };
    follow();
    page.addEventListener('scroll', follow, { passive: true });
    return () => page.removeEventListener('scroll', follow);
  }, [headings]);

  // A long list scrolls in its own box, the marked item in sight
  useEffect(() => {
    const list = nav.current;
    const item = list?.querySelector<HTMLElement>('[aria-current]');
    if (!list || !item) return;
    const above = item.offsetTop - list.scrollTop;
    const below = above + item.offsetHeight - list.clientHeight;
    if (above < 0) list.scrollTop += above;
    else if (below > 0) list.scrollTop += below;
  }, [current]);

  const jump = (id: string) => {
    const page = scroller();
    const heading = page?.querySelector(`[id="${id}"]`);
    if (!page || !heading) return;
    heading.scrollIntoView({ block: 'start' });
    pressed.current = { id, at: page.scrollTop };
    setCurrent(id);
    onJump?.(id);
  };

  const item = ({ id, text }: NavHeading, className = '') => (
    <button
      type="button"
      className={className}
      aria-current={id === current ? 'location' : undefined}
      onClick={() => jump(id)}
    >
      {text}
    </button>
  );

  return (
    <nav ref={nav} className={styles.nav} aria-label={label} data-page-nav>
      <strong className={styles.label}>{label}</strong>
      {headings.map(heading => {
        const inside = heading.headings ?? [];
        const isOpen = heading.id === current || inside.some(h => h.id === current);
        return (
          <Fragment key={heading.id}>
            {item(heading, isOpen ? styles.open : '')}
            {isOpen && inside.map(h => <Fragment key={h.id}>{item(h, styles.inside)}</Fragment>)}
          </Fragment>
        );
      })}
    </nav>
  );
}
