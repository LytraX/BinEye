/**
 * The Secret node: a value typed here, or from the document's `.env` file, that the sheet doesn't
 * have (stores/secrets.ts). Its field shows dots; a value that is set shows a fixed row of them,
 * whatever its length.
 */
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuEye, LuEyeOff } from 'react-icons/lu';
import type { TranslationKey } from '@i18n';
import type { ConnectionPointDefinition } from '@shared/domain/ports';
import { ask } from '@shared/ui/dialog-system/ask';
import { FIELD_BAR_HEIGHT } from '@shared/tools/bitsmixer/input-field-layout';
import {
  SECRET_FORMS,
  secretBytes,
  secretType,
  type SecretForm,
} from '@shared/tools/bitsmixer/projection/secret';
import {
  FILE_OUT,
  type SecretNode as SecretNodeModel,
} from '@shared/tools/bitsmixer/projection/sheet';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import { EdgeField } from '@ui/controls/edge-field/edge-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { inputHeader } from '@/bitsmixer/features/nodes/input-header';
import { glyphOf } from '@/bitsmixer/features/nodes/port-glyph';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import {
  forgetSecret,
  isInSecretsFile,
  setSecret,
  useSecrets,
  type SecretNote,
  type SecretsFile,
} from '@/bitsmixer/stores/secrets';
import { documents } from '@/bitsmixer/features/document/document';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { chooseSecretsFile, leaveSecretsFile } from './secrets-file';
import styles from './secret-node.module.scss';

const K = 'tools.bitsmixer.nodes.secret';
const WIDTH = 300;
const DOT = '•';
const DOTS = DOT.repeat(12);

const dots = (text: string) => text.replace(/[^\r\n]/g, DOT);
const seen = (text: string) => text;

/** A copy of what is typed is of the dots, until the eye shows it */
const keepIn = (e: React.SyntheticEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/** The field a value is typed in. What is typed is its own until it's confirmed */
function SecretField({
  name,
  form,
  isChange,
  onTyping,
  onFinish,
}: {
  name: string;
  form: SecretForm;
  /** In place of a value that is set, asked for in the menu */
  isChange: boolean;
  onTyping: () => void;
  onFinish: (isHeld: boolean) => void;
}) {
  const { t } = useTranslation();
  const [isSeen, setSeen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // One that is typed in already goes on as it is when the file brings a value
  const [startsOpen] = useState(isChange);
  const check = useCallback(
    (text: string) => (text ? formProblem(form, text, key => t(key)) : null),
    [form, t]
  );
  const eye = t(`${K}.${isSeen ? 'hide' : 'show'}`);
  return (
    <>
      <div
        className={styles.field}
        // A picture made while something is typed has none of it
        data-export-text={t(`${K}.placeholder`)}
        data-export-text-start
        {...(isSeen ? {} : { onCopy: keepIn, onCut: keepIn, onDragStart: keepIn })}
      >
        <EdgeField
          text=""
          view={isSeen ? seen : dots}
          className={cc([styles.value, !isSeen && styles.dotted])}
          check={check}
          form={form}
          lines={form === 'text'}
          isSecret
          placeholder={t(`${K}.placeholder`)}
          label={t(`${K}.value`, { name })}
          editRequest={startsOpen ? 1 : undefined}
          onTyping={onTyping}
          onConfirm={value => setSecret(name, value)}
          onDraft={setProblem}
          onFinish={isHeld => {
            setSeen(false);
            onFinish(isHeld);
          }}
          chips={({ text }) =>
            text && (
              <EdgeChip
                active={isSeen}
                aria-label={eye}
                aria-pressed={isSeen}
                data-bm-secret-eye
                onClick={() => setSeen(!isSeen)}
              >
                {isSeen ? <LuEyeOff /> : <LuEye />}
                <HoverHint kind="help" hint={() => eye} />
              </EdgeChip>
            )
          }
        />
      </div>
      {problem !== null && <Problem text={problem} />}
    </>
  );
}

const Problem = ({ text }: { text: string }) => (
  <div className={cc([nodeStyles.fileFailure, styles.problem])} role="alert">
    {text}
  </div>
);

/** Why a value isn't in its form; the value is no part of the words */
function formProblem(
  form: SecretForm,
  value: string,
  t: (key: `${typeof K}.${'notHex' | 'notBase64'}`) => string
): string | null {
  if (form === 'text' || secretBytes(form, value)) return null;
  return t(form === 'hex' ? `${K}.notHex` : `${K}.notBase64`);
}

type Translate = ReturnType<typeof useTranslation>['t'];

/** What the file says of a secret, or what is wrong with the file */
function fileText(
  t: Translate,
  name: string,
  file: SecretsFile,
  note: Exclude<SecretNote, 'typed'>
): string {
  const E = `${K}.env` as const;
  const values = { name, file: file.name };
  if (file.problem) return t(`${E}.problem.${file.problem}`, values);
  if (typeof note !== 'string') return t(`${E}.${note.why}`, { ...values, line: note.line });
  if (note === 'file') return t(`${E}.from`, values);
  if (note === 'notInFile' && file.unreadLine)
    return t(`${E}.notInFileUnread`, { ...values, line: file.unreadLine });
  return t(`${E}.${note}`, values);
}

/** Where the value is from and how long it's there */
function Kept({ name }: { name: string }) {
  const { t } = useTranslation();
  const file = useSecrets(s => s.file);
  const note = useSecrets(s => s.notes[name]);
  if (!file || !note || note === 'typed')
    return <div className={styles.kept}>{t(`${K}.kept`)}</div>;
  return (
    <div className={styles.kept} data-bm-secret-file>
      <span className={styles.file}>
        {fileText(t, name, file, note)}
        <HoverHint kind="state" hint={() => file.path} />
      </span>
    </div>
  );
}

function SecretNodeComponent(props: BmNodeProps<SecretNodeModel>) {
  const { node } = props;
  const { id, name, form } = node;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const loads = useSheetStore(s => s.loads);
  const value = useSecrets(s => s.values[name]);
  const isTyped = useSecrets(s => s.notes[name] === 'typed');
  const hasFile = useSecrets(s => s.file !== null);
  // The name whose value is being changed: another name, or another document's, is another value
  const secret = `${loads}/${name}`;
  const [changing, setChanging] = useState<string | null>(null);
  const isSet = value !== undefined;
  const isChange = isSet && changing === secret;
  const problem = isSet ? formProblem(form, value, key => t(key)) : null;

  const forget = async () => {
    const yes = await ask({
      title: t(`${K}.forgetTitle`, { name }),
      content: isInSecretsFile(name)
        ? t(`${K}.env.forgetText`, { file: useSecrets.getState().file?.name })
        : t(`${K}.forgetText`),
      buttons: [{ label: t(`${K}.forgetConfirm`), value: true, color: 'danger' }],
      cancel: t('ui.cancel'),
      icon: 'warning',
    });
    if (yes) forgetSecret(name);
  };

  const change = () => setChanging(secret);
  const menuItems = [
    ...(isSet ? [{ label: t(`${K}.${isTyped ? 'change' : 'env.change'}`), onAction: change }] : []),
    ...(isTyped ? [{ label: t(`${K}.forget`), onAction: () => void forget() }] : []),
    ...(documents.host === 'desktop'
      ? [
          {
            label: t(`${K}.env.${hasFile ? 'changeFile' : 'take'}`),
            onAction: () => void chooseSecretsFile(),
          },
        ]
      : []),
    ...(hasFile ? [{ label: t(`${K}.env.leave`), onAction: () => void leaveSecretsFile() }] : []),
  ];

  const anchorRefs = useMemo(
    () => new Map<string, React.RefObject<HTMLElement | null>>([[FILE_OUT, outRef]]),
    []
  );
  const type = secretType(form);
  const connectionDefinitions = useMemo<ConnectionPointDefinition[]>(
    () => [
      {
        id: FILE_OUT,
        type: 'transmitter',
        x: 1,
        y: 0.8,
        dataType: type,
        glyph: glyphOf(type),
        description: { key: `${K}.output` satisfies TranslationKey },
        positionMode: 'anchor',
        anchorId: FILE_OUT,
        anchorVerticalAlign: 'center',
      },
    ],
    [type]
  );

  return (
    <BmNodeFrame
      {...props}
      {...inputHeader(node)}
      width={WIDTH}
      menuItems={menuItems}
      connectionDefinitions={connectionDefinitions}
      anchorRefs={anchorRefs}
    >
      <div className={nodeStyles.inputWrap} data-bm-secret={isSet ? 'set' : 'empty'}>
        <div className={nodeStyles.inputBody} onMouseDown={e => e.stopPropagation()}>
          <div className={nodeStyles.monitorBar} style={{ height: FIELD_BAR_HEIGHT }}>
            <span className={nodeStyles.monitorTools} data-monitor-tools>
              <span className={nodeStyles.entropyMode} data-node-control>
                <Segmented<SecretForm>
                  options={SECRET_FORMS.map(value => ({ value, label: t(`${K}.forms.${value}`) }))}
                  value={form}
                  label={t(`${K}.form`)}
                  onChange={form => useSheetStore.getState().setInputFields(id, { form })}
                />
              </span>
            </span>
          </div>
          <div className={styles.body}>
            {isSet && !isChange ? (
              <>
                <div className={styles.set} role="img" aria-label={t(`${K}.set`, { name })}>
                  {DOTS}
                </div>
                {problem !== null && <Problem text={problem} />}
              </>
            ) : (
              <SecretField
                key={secret}
                name={name}
                form={form}
                isChange={isChange}
                onTyping={change}
                onFinish={isHeld => {
                  if (!isHeld) setChanging(null);
                }}
              />
            )}
            <Kept name={name} />
          </div>
        </div>
        <ResultStrip
          ref={outRef}
          nodeId={id}
          type={type}
          idleText={isSet && problem === null ? undefined : t(`${K}.none`)}
        />
      </div>
    </BmNodeFrame>
  );
}

export const SecretNode = memo(SecretNodeComponent);
