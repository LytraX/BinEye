/**
 * How the app draws each of the documentation's components (src-shared/typescript/docs/
 * components.ts has their properties and their text form). A component without a view here doesn't
 * compile.
 */
import { useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { LuArrowUpRight, LuInfo } from 'react-icons/lu';
import type { DocComponentData, DocComponentName } from '@shared/docs/components';
import { opExampleId, readExampleDocument } from '@features/examples';
import { formatShortcut } from '@ui/menu/utils';
import { categoryStyle } from './category-style';
import { GraphDrawing } from './drawing';
import { OpenExample } from './open-example';
import { Run } from './page-body';
import { Picture } from './picture';
import styles from './doc-components.module.scss';

export type DocView<Name extends DocComponentName> = (props: {
  data: DocComponentData[Name];
  children?: ReactNode;
}) => ReactNode;

function Op({ data: { title, address, category } }: { data: DocComponentData['Op'] }) {
  return (
    <Link to={address} className={styles.op} style={categoryStyle(category)}>
      {title}
    </Link>
  );
}

function OpCard({ data: { op, line, drawing } }: { data: DocComponentData['OpCard'] }) {
  if (!line) return <GraphDrawing drawing={drawing} />;
  return (
    <figure className={styles.card} style={categoryStyle(op.category)}>
      <figcaption>
        <Link to={op.address}>{op.title}</Link>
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
  const id = opExampleId(open);
  return (
    <figure className={styles.example} data-doc-example={open}>
      <figcaption>
        <p>
          <Run>{caption}</Run>
        </p>
        <button
          type="button"
          className={styles.open}
          onClick={() =>
            openExample({ id, kind: 'bitsmixer', load: () => readExampleDocument(id) })
          }
        >
          {t('docs.openExample')}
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
  Op,
  OpCard,
  Example,
  Keys,
  Note,
  Picture,
};
