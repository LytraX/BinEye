/**
 * How the app draws each of the documentation's components (src-shared/typescript/docs/
 * components.ts has their properties and their text form). A component without a view here doesn't
 * compile.
 */
import { useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { LuArrowUpRight, LuInfo } from 'react-icons/lu';
import type { DocComponentData, DocComponentName, PageLink } from '@shared/docs/components';
import { docExampleId, readExampleDocument } from '@features/examples';
import { formatShortcut } from '@ui/menu/utils';
import { categoryStyle } from './category-style';
import { GraphDrawing } from './drawing';
import { OpenExample } from './open-example';
import { Run } from './page-body';
import { Picture } from './picture';
import { TOOL_LOOKS } from './tool-look';
import styles from './doc-components.module.scss';

export type DocView<Name extends DocComponentName> = (props: {
  data: DocComponentData[Name];
  children?: ReactNode;
}) => ReactNode;

function NamedPage({ data: { title, address, category } }: { data: PageLink }) {
  return (
    <Link to={address} className={styles.op} style={categoryStyle(category)}>
      {title}
    </Link>
  );
}

function Card({ data: { page, line, drawing } }: { data: DocComponentData['OpCard'] }) {
  if (!line) return <GraphDrawing drawing={drawing} />;
  return (
    <figure className={styles.card} style={categoryStyle(page.category)}>
      <figcaption>
        <Link to={page.address}>{page.title}</Link>
        <p>
          <Run>{line}</Run>
        </p>
      </figcaption>
      <GraphDrawing drawing={drawing} />
    </figure>
  );
}

function Example({ data: { caption, drawing, open } }: { data: DocComponentData['Example'] }) {
  const { t } = useTranslation();
  const openExample = useContext(OpenExample);
  const id = docExampleId(open);
  const { example: kind, openLabel } = TOOL_LOOKS[drawing.tool];
  return (
    <figure className={styles.example} data-doc-example={open}>
      <figcaption>
        <p>
          <Run>{caption}</Run>
        </p>
        <button
          type="button"
          className={styles.open}
          onClick={() => openExample({ id, kind, load: () => readExampleDocument(id) })}
        >
          {t(openLabel)}
          <LuArrowUpRight aria-hidden />
        </button>
      </figcaption>
      <GraphDrawing drawing={drawing} />
    </figure>
  );
}

function Keys({ data: { keys } }: { data: DocComponentData['Keys'] }) {
  return <kbd className={styles.keys}>{formatShortcut(keys)}</kbd>;
}

function Note({ children }: { children?: ReactNode }) {
  return (
    <aside className={styles.remark}>
      <LuInfo aria-hidden />
      <div>{children}</div>
    </aside>
  );
}

export const DOC_VIEWS: { [Name in DocComponentName]: DocView<Name> } = {
  Op: NamedPage,
  Node: NamedPage,
  Operation: NamedPage,
  OpCard: Card,
  NodeCard: Card,
  Example,
  Keys,
  Note,
  Picture,
};
