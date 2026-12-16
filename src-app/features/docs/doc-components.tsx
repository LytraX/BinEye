/**
 * How the app draws each of the documentation's components (src-shared/typescript/docs/
 * components.ts has their properties and their text form). A component without a view here doesn't
 * compile.
 */
import { createContext, Fragment, useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router';
import { LuArrowUpRight, LuInfo } from 'react-icons/lu';
import type { DocComponentData, DocComponentName, PageLink } from '@shared/docs/components';
import { MAC_KEYS_ATTRIBUTE } from '@shared/docs/static-page';
import { docExampleId, readExampleDocument } from '@features/examples';
import type { SettingsLocationState } from '@features/settings/registry';
import { formatShortcut, shownOnMac } from '@ui/menu/utils';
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

/** Whether a page is drawn for readers of every system: its shortcuts have a Mac's keys with them */
export const ForEverySystem = createContext(false);

function Keys({ data: { ways, mac } }: { data: DocComponentData['Keys'] }) {
  const shown = ((shownOnMac && mac) || ways).map((way, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <kbd className={styles.keys}>{formatShortcut(way, key => key)}</kbd>
    </Fragment>
  ));
  if (!useContext(ForEverySystem)) return shown;
  const onMac = (mac ?? ways).map(way => formatShortcut(way, key => key, 'macos'));
  return <span {...{ [MAC_KEYS_ATTRIBUTE]: JSON.stringify(onMac) }}>{shown}</span>;
}

function Setting({ data: { title, address } }: { data: DocComponentData['Setting'] }) {
  const { pathname } = useLocation();
  // Closing the settings comes back to the page
  const state: SettingsLocationState = { from: pathname };
  return (
    <Link to={address} state={state}>
      {title}
    </Link>
  );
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
  Setting,
  OpCard: Card,
  NodeCard: Card,
  Example,
  Keys,
  Note,
  Picture,
};
