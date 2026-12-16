/** A page's body: its blocks and their runs of text, as `body.ts` has them */
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import cc from 'classcat';
import type { Block, ComponentUse, Field, IndexItem, Inline } from '@shared/docs/body';
import type { DocComponentName } from '@shared/docs/components';
import type { SectionId } from '@shared/docs/sections';
import AppIcon from '@assets/appicon.svg?react';
import { toolIcon } from '@features/welcome/kind-appearance';
import { categoryStyle } from './category-style';
import { DOC_VIEWS, type DocView } from './doc-components';
import { DocLink } from './doc-link';
import styles from './page-body.module.scss';

export function Run({ children }: { children: readonly Inline[] }) {
  return children.map((child, i) => <Piece key={i}>{child}</Piece>);
}

function Piece({ children: piece }: { children: Inline }): ReactNode {
  if (typeof piece === 'string') return piece;
  switch (piece.kind) {
    case 'strong':
      return (
        <strong>
          <Run>{piece.children}</Run>
        </strong>
      );
    case 'em':
      return (
        <em>
          <Run>{piece.children}</Run>
        </em>
      );
    case 'code':
      return (
        <code>
          <Run>{piece.children}</Run>
        </code>
      );
    case 'link':
      return (
        <DocLink href={piece.href}>
          <Run>{piece.children}</Run>
        </DocLink>
      );
    case 'slot':
      return <span className={styles.slot}>{piece.name}</span>;
    case 'break':
      return <br />;
    case 'component':
      return <Component use={piece} />;
  }
}

function Component({ use }: { use: ComponentUse<Inline[]> | ComponentUse<Block[]> }) {
  // The table pairs each name with its own data, which a name that's only known here can't say
  const View = DOC_VIEWS[use.name] as DocView<DocComponentName>;
  const inner = use.children?.length ? (
    use.name === 'Note' ? (
      <Blocks>{use.children as Block[]}</Blocks>
    ) : (
      <Run>{use.children as Inline[]}</Run>
    )
  ) : undefined;
  return <View data={use.data}>{inner}</View>;
}

export function Blocks({ children }: { children: readonly Block[] }) {
  return children.map((block, i) => <BlockView key={i} block={block} />);
}

function BlockView({ block }: { block: Block }): ReactNode {
  switch (block.kind) {
    case 'heading': {
      const Heading = block.level === 2 ? 'h2' : 'h3';
      return (
        <Heading id={block.id}>
          <Run>{block.children}</Run>
          <Anchor id={block.id} />
        </Heading>
      );
    }
    case 'paragraph':
      return (
        <p>
          <Run>{block.children}</Run>
        </p>
      );
    case 'list':
      return <List {...block} />;
    case 'code':
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote>
          <Blocks>{block.children}</Blocks>
        </blockquote>
      );
    case 'table':
      return <Table {...block} />;
    case 'rule':
      return <hr />;
    case 'fields':
      return <Fields items={block.items} />;
    case 'index':
      return <Index look={block.look} items={block.items} />;
    case 'component':
      return <Component use={block} />;
  }
}

/** A heading's own address, beside it on hover */
function Anchor({ id }: { id: string }) {
  return (
    <span className={styles.anchor} aria-hidden>
      <DocLink href={`#${id}`}>#</DocLink>
    </span>
  );
}

function List({ start, fold, items }: Extract<Block, { kind: 'list' }>) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // One or two more than the fold say themselves instead of a button that would say so
  const folds = fold !== undefined && items.length > fold + 2;
  const Kind = start === undefined ? 'ul' : 'ol';
  return (
    <>
      <Kind {...(start !== undefined && start !== 1 ? { start } : {})}>
        {items.map((item, i) => (
          // A folded item is in the page all the same, for who reads it without a script
          <li key={i} hidden={folds && !open && i >= fold}>
            <Blocks>{item}</Blocks>
          </li>
        ))}
      </Kind>
      {folds && (
        <button
          type="button"
          className={styles.more}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? t('docs.showLess') : t('docs.showAll', { count: items.length })}
        </button>
      )}
    </>
  );
}

function Table({ head, rows, rowIds }: Extract<Block, { kind: 'table' }>) {
  return (
    <div className={styles.frame}>
      <table>
        {head.length > 0 && (
          <thead>
            <tr>
              {head.map((cell, i) => (
                <th key={i}>
                  <Run>{cell}</Run>
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} id={rowIds?.[i]}>
              {row.map((cell, k) =>
                // Without a heading row, the first cell names its row
                k === 0 && head.length === 0 ? (
                  <th key={k} scope="row">
                    <Run>{cell}</Run>
                  </th>
                ) : (
                  <td key={k}>
                    <Run>{cell}</Run>
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Fields({ items }: { items: readonly Field[] }) {
  return (
    <dl className={styles.fields}>
      {items.map(({ id, name, type, text, values, facts }) => (
        <div key={id} id={id} className={styles.field}>
          <dt>
            {name}
            <span className={styles.type}>{type}</span>
          </dt>
          <dd>
            <p>
              <Run>{text}</Run>
            </p>
            {values && (
              <ul className={styles.values}>
                {values.map((value, i) => (
                  <li key={i}>{value}</li>
                ))}
              </ul>
            )}
            {facts.length > 0 && (
              <p className={styles.facts}>
                {facts.map((fact, i) => (
                  <span key={i}>
                    {fact.name}
                    {fact.text.length > 0 && (
                      <b>
                        <Run>{fact.text}</Run>
                      </b>
                    )}
                  </span>
                ))}
              </p>
            )}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const SECTION_ICONS: Partial<Record<SectionId, typeof AppIcon>> = { ...toolIcon, app: AppIcon };

function SectionIcon({ section }: { section: SectionId }) {
  const Icon = SECTION_ICONS[section];
  return Icon ? <Icon className={styles.itemIcon} aria-hidden /> : null;
}

/** The mark a node goes by in the app, beside its name */
export const NodeSymbol = ({ children }: { children: string }) => (
  <code className={styles.symbol}>{children}</code>
);

/** Pages to go to: cards side by side, or a line each */
export function Index({ look, items }: { look: 'cards' | 'rows'; items: readonly IndexItem[] }) {
  return (
    <ul className={look === 'cards' ? styles.cards : styles.rows}>
      {items.map(({ title, symbol, address, line, category, section, note }) => (
        <li key={address}>
          <Link
            to={address}
            className={cc([styles.item, !!category && styles.coloured])}
            style={categoryStyle(category)}
          >
            <span className={styles.itemTitle}>
              {section && <SectionIcon section={section} />}
              {title}
              {symbol && <NodeSymbol>{symbol}</NodeSymbol>}
              {note && <span className={styles.note}>{note}</span>}
            </span>
            {line && <span className={styles.line}>{line}</span>}
          </Link>
        </li>
      ))}
    </ul>
  );
}
