/**
 * The file row of both tools: New, Open and Save, undo and redo, a tool's clipboard commands, then
 * the document's name with its mark while it has changes and its close button, and a tool's own marks
 * at the right edge. Words' main toolbar and BitsMixer's document bar are this row: they say what
 * each part does and when it's enabled; the parts, their words and their look are here.
 *
 * In a narrow row (its own width, in the styles) New, Open and Save are their icons, with the word
 * on hover. What's obvious has no hover: the arrows, the close button, a button with its word.
 */
import { useRef, type ReactNode } from 'react';
import { LinearProgress } from '@mui/joy';
import { LuFolderOpen, LuPlus, LuSave, LuX, LuInfo, LuCircleX } from 'react-icons/lu';
import { useTranslation } from 'react-i18next';
import { hintProps } from '@ui/controls/hint-tooltip';
import { FlatButton } from '@ui/controls/flat-button/flat-button';
import {
  SplitButton,
  type SplitButtonItem,
  type SplitButtonMenu,
} from '@ui/controls/flat-button/split-button';
import { CopyIndicator } from '@ui/copy-feedback';
import { useCloseCommand } from './use-close-command';
import { DocumentName, type DocumentNameProps } from './document-name';
import { useSaveKey, type SaveKey } from './use-save-key';
import styles from './file-toolbar.module.scss';

type DataAttributes = Record<`data-${string}`, string>;

export interface FileToolbarAction {
  onClick: () => void;
  disabled?: boolean;
  /** `data-*` attributes for the button (the e2e checks find them) */
  data?: DataAttributes;
}

/** An icon that always has its hover (undo, redo, paste) */
export interface FileToolbarIcon extends Omit<FileToolbarAction, 'onClick'> {
  onClick: (button: HTMLElement) => void;
  label: string;
  hint: string;
  stateHint?: string;
  icon: ReactNode;
}

export interface FileToolbarProps {
  /** `kinds`: the documents its menu offers; no menu without them */
  newFile: FileToolbarAction & { kinds?: SplitButtonItem[] };
  /** `menu`: the recent documents; no arrow without it */
  open: FileToolbarAction & { menu?: SplitButtonMenu };
  /** Its key does the same */
  save: FileToolbarAction & Pick<SaveKey, 'settle' | 'isItsWindow'>;
  saveAs: FileToolbarAction;
  undo: FileToolbarIcon;
  redo: FileToolbarIcon;
  /** The clipboard's commands, after undo and redo: none in a tool without them */
  clipboard?: readonly FileToolbarIcon[];
  close: FileToolbarAction;
  /** The document's name */
  name: string;
  /** Its file's full path, where there is one: the name's menu shows and copies it */
  path?: string | null;
  /** The document has changes: a mark before its name */
  dirty: boolean;
  /** The name's hover: its path, or why it has none */
  nameHint: ReactNode;
  /** `data-*` attributes for the name */
  nameData?: DataAttributes;
  /** What more the popover of the name says (`DocumentName`) */
  nameAbout?: DocumentNameProps['about'];
  /** A tool's marks at the right edge (BitsMixer: busy, saved in the browser) */
  marks?: ReactNode;
  /** Lines under the row (a progress bar, a message) */
  children?: ReactNode;
  className?: string;
  /** `data-*` attributes for the row's root */
  data?: DataAttributes;
}

/** New, Open or Save: its word, or its icon where the row has no room for the words */
function WordButton({
  word,
  icon,
  iconToo = false,
  onClick,
  disabled,
  data,
}: FileToolbarAction & {
  word: string;
  icon: ReactNode;
  /** The icon stands beside the word as well */
  iconToo?: boolean;
}) {
  const wordRef = useRef<HTMLSpanElement | null>(null);

  return (
    <span
      {...hintProps(() => ({ help: wordRef.current?.getClientRects().length === 0 ? word : null }))}
      className={styles.tip}
    >
      <FlatButton aria-label={word} disabled={disabled} onClick={onClick} {...data}>
        <span className={iconToo ? styles.icon : `${styles.icon} ${styles.spare}`} aria-hidden>
          {icon}
        </span>
        <span ref={wordRef} className={styles.word}>
          {word}
        </span>
      </FlatButton>
    </span>
  );
}

function HintedIcon({ label, hint, stateHint, icon, onClick, disabled, data }: FileToolbarIcon) {
  return (
    <span
      {...hintProps({ full: hint, help: hint, state: stateHint ?? (disabled ? hint : null) })}
      className={styles.tip}
    >
      <FlatButton
        className={styles.hinted}
        aria-label={label}
        disabled={disabled}
        onClick={e => onClick(e.currentTarget)}
        {...data}
      >
        <CopyIndicator>{icon}</CopyIndicator>
      </FlatButton>
    </span>
  );
}

export function FileToolbar({
  newFile: { kinds, ...newFile },
  open: { menu: recent, ...open },
  save: { settle, isItsWindow, ...save },
  saveAs,
  undo,
  redo,
  clipboard = [],
  close,
  name,
  path,
  dirty,
  nameHint,
  nameData,
  nameAbout,
  marks,
  children,
  className,
  data,
}: FileToolbarProps) {
  const { t } = useTranslation();
  useSaveKey({ ...save, settle, isItsWindow });
  const row = useRef<HTMLDivElement | null>(null);
  useCloseCommand(row, close);
  const newButton = <WordButton word={t('ui.new')} icon={<LuPlus />} iconToo {...newFile} />;
  const openButton = <WordButton word={t('ui.open')} icon={<LuFolderOpen />} {...open} />;
  return (
    <div className={className} {...data}>
      <div ref={row} className={styles.row}>
        <div className={styles.actions}>
          {kinds ? (
            <SplitButton menuLabel={t('ui.fileToolbar.newMenu')} items={kinds}>
              {newButton}
            </SplitButton>
          ) : (
            newButton
          )}
          {recent ? (
            <SplitButton
              menuLabel={t('ui.fileToolbar.openMenu')}
              menu={{ ...recent, disabled: open.disabled }}
            >
              {openButton}
            </SplitButton>
          ) : (
            openButton
          )}
          <SplitButton
            menuLabel={t('ui.fileToolbar.saveMenu')}
            items={[{ key: 'saveAs', label: t('ui.saveAs'), ...saveAs }]}
          >
            <WordButton word={t('ui.save')} icon={<LuSave />} {...save} />
          </SplitButton>
          <span className={styles.divider} />
          <HintedIcon {...undo} />
          <HintedIcon {...redo} />
          {clipboard.length > 0 && <span className={styles.divider} />}
          {clipboard.map((command, i) => (
            <HintedIcon key={i} {...command} />
          ))}
          <span className={styles.divider} />
        </div>
        <div className={styles.document}>
          <span className={styles.unsaved}>
            {dirty && <span role="img" aria-label={t('ui.fileToolbar.unsaved')} />}
          </span>
          <DocumentName name={name} path={path} hint={nameHint} data={nameData} about={nameAbout} />
          <FlatButton
            className={styles.close}
            aria-label={t('ui.close')}
            disabled={close.disabled}
            onClick={close.onClick}
            {...close.data}
          >
            <LuX aria-hidden />
          </FlatButton>
        </div>
        <div className={styles.marks}>{marks}</div>
      </div>
      {children}
    </div>
  );
}

/** A long task's progress, under the row */
export function FileToolbarProgress({ done, total }: { done: number; total: number }) {
  return (
    <LinearProgress
      determinate
      size="sm"
      value={(done / Math.max(1, total)) * 100}
      sx={{ '--LinearProgress-radius': 0 }}
    />
  );
}

export function FileToolbarMessage({
  kind,
  text,
  actions = [],
  onClose,
  data,
}: {
  kind: 'error' | 'info';
  text: string;
  actions?: { label: string; onClick: () => void }[];
  onClose: () => void;
  data?: Record<`data-${string}`, string>;
}) {
  const { t } = useTranslation();
  return (
    <div className={styles.message} {...data}>
      <figure className={styles[kind]}>
        {kind === 'error' ? <LuCircleX /> : <LuInfo />}
        <span>
          {text}
          {actions.map(({ label, onClick }) => (
            <FlatButton key={label} className={styles.messageAction} onClick={onClick}>
              {label}
            </FlatButton>
          ))}
        </span>
      </figure>
      <FlatButton aria-label={t('ui.close')} onClick={onClose}>
        <LuX />
      </FlatButton>
    </div>
  );
}
