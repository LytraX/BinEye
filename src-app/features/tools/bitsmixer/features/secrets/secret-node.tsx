/**
 * The Secret node: a value typed here, from the document's `.env` file or kept on this device, that
 * the sheet doesn't have (stores/secrets.ts). Its field shows dots; a value that is set shows a
 * fixed row of them, whatever its length.
 */
import React, {
  memo,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import { LuChevronDown, LuEye, LuEyeOff } from 'react-icons/lu';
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
import { KEPT_IN } from '@ui/controls/dialog-field/kept-in';
import { EdgeField } from '@ui/controls/edge-field/edge-field';
import { HoverHint } from '@ui/controls/hint-tooltip';
import { Segmented } from '@ui/controls/segmented/segmented';
import { ContextMenu } from '@ui/menu';
import { BmNodeFrame, type BmNodeProps } from '@/bitsmixer/features/nodes/bm-node-frame';
import { inputHeader } from '@/bitsmixer/features/nodes/input-header';
import { glyphOf } from '@/bitsmixer/features/nodes/port-glyph';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { ResultStrip } from '@/bitsmixer/features/nodes/result-strip';
import nodeStyles from '@/bitsmixer/features/nodes/bm-node.module.scss';
import {
  forgetSecret,
  isInSecretsFile,
  isOnDevice,
  setSecret,
  useSecrets,
  type DeviceNote,
  type DocumentNote,
  type SecretNote,
  type SecretsFile,
} from '@/bitsmixer/stores/secrets';
import { documents } from '@/bitsmixer/features/document/document';
import { useDocStore } from '@/bitsmixer/stores/doc-store';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { goToSettings } from '@features/agents/agent-navigation';
import { unlockDevice } from '@features/secrets/device-dialogs';
import { stopWaiting, useDeviceSecrets } from '@features/secrets/device-store';
import { allowOnDocument, keepTyped, leaveOnDocument, useCanKeepOnDevice } from './device';
import { changeDocumentPassword, keepInDocument, takeOut, unlockDocument } from './in-document';
import { chooseSecretsFile, leaveSecretsFile, permitSecretsFile } from './secrets-file';
import styles from './secret-node.module.scss';

const K = 'tools.bitsmixer.nodes.secret';
const WIDTH = 300;
const DOT = '•';
const DOTS = DOT.repeat(12);

const dots = (text: string) => text.replace(/[^\r\n]/g, DOT);
const seen = (text: string) => text;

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
        {...(isSeen ? {} : KEPT_IN)}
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
  note: Exclude<SecretNote, 'typed' | 'device' | 'document'>
): string {
  const E = `${K}.env` as const;
  const values = { name, file: file.name };
  if (file.problem) return t(`${E}.problem.${file.problem}`, values);
  if (typeof note !== 'string') return t(`${E}.${note.why}`, { ...values, line: note.line });
  if (note === 'file') return t(`${E}.${file.isOnlyHeld ? 'fromHeld' : 'from'}`, values);
  if (note === 'notInFile' && file.unreadLine)
    return t(`${E}.notInFileUnread`, { ...values, line: file.unreadLine });
  return t(`${E}.${note}`, values);
}

type Act = [label: string, run: () => void];

/** A line under the value, with what can be done about it: a button, or one that opens several */
const KeptLine = ({ children, act }: { children: ReactNode; act?: Act | ReactElement }) => (
  <div className={styles.kept}>
    <span className={styles.words}>{children}</span>
    {Array.isArray(act) ? <NodeActionButton onClick={act[1]}>{act[0]}</NodeActionButton> : act}
  </div>
);

function KeepButton({ places }: { places: readonly Act[] }) {
  const { t } = useTranslation();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const close = () => setAnchor(null);
  return (
    <>
      <NodeActionButton
        aria-haspopup="menu"
        aria-expanded={!!anchor}
        onClick={event => setAnchor(event.currentTarget)}
      >
        {t(`${K}.keep`)}
        <LuChevronDown aria-hidden />
      </NodeActionButton>
      {anchor && (
        <ContextMenu open anchorEl={anchor} triggerEl={anchor} onClose={close}>
          {places.map(([label, run]) => (
            <ContextMenu.Item
              key={label}
              label={label}
              onAction={() => {
                close();
                run();
              }}
            />
          ))}
        </ContextMenu>
      )}
    </>
  );
}

/** What this device has for the name, where nothing before it gives a value */
function OnDevice({
  name,
  note,
  run,
}: {
  name: string;
  note: DeviceNote;
  run: (work: () => Promise<unknown>) => void;
}) {
  const { t } = useTranslation();
  const D = `${K}.device` as const;
  switch (note) {
    case 'ready':
    case 'reading':
      return <KeptLine>{t(`${D}.kept`)}</KeptLine>;
    case 'offered':
      return (
        <KeptLine act={[t(`${D}.use`), () => run(() => allowOnDocument(name))]}>
          {t(`${D}.offered`, { name })}
        </KeptLine>
      );
    case 'locked':
      return (
        <KeptLine act={[t(`${D}.unlock`), () => run(unlockDevice)]}>{t(`${D}.locked`)}</KeptLine>
      );
    default:
      return (
        <KeptLine
          // Only the desktop's Settings have them
          act={
            documents.host === 'desktop'
              ? [t(`${D}.settings`), () => goToSettings('secrets')]
              : undefined
          }
        >
          {t(`${D}.${note === 'failed' ? 'failed' : 'closed'}`)}
        </KeptLine>
      );
  }
}

/** What the document keeps for the name, where it isn't said with the device's */
function InDocument({ note }: { note: DocumentNote }) {
  const { t } = useTranslation();
  const D = `${K}.document` as const;
  switch (note) {
    case 'locked':
      return (
        <KeptLine act={[t(`${K}.device.unlock`), () => void unlockDocument()]}>
          {t(`${D}.locked`)}
        </KeptLine>
      );
    case 'damaged':
    case 'newer':
      return <KeptLine>{t(`${D}.${note}`)}</KeptLine>;
    default:
      return <KeptLine>{t(`${D}.kept`)}</KeptLine>;
  }
}

/** Where the value is from and how long it's there */
function Kept({ name }: { name: string }) {
  const { t } = useTranslation();
  const file = useSecrets(s => s.file);
  const note = useSecrets(s => s.notes[name]);
  const onDevice = useSecrets(s => s.device[name]);
  const inDocument = useSecrets(s => s.document[name]);
  const isWaiting = useDeviceSecrets(s => s.isWaiting);
  const canKeepHere = useCanKeepOnDevice();
  const isTrusted = useDocStore(s => s.isTrusted);
  const [isAsked, setAsked] = useState(false);
  const run = (work: () => Promise<unknown>) => {
    setAsked(true);
    void work().finally(() => setAsked(false));
  };

  if (isAsked && isWaiting)
    return (
      <KeptLine act={[t('ui.secrets.stopWaiting'), stopWaiting]}>
        {t('ui.secrets.waiting')}
      </KeptLine>
    );
  if (note === 'typed') {
    const onThisDevice = () => run(() => keepTyped(name));
    const inIt = () => void keepInDocument(name);
    const canKeepInIt = inDocument !== 'newer';
    let act: Act | ReactElement | undefined;
    if (canKeepHere && canKeepInIt)
      act = (
        <KeepButton
          places={[
            [t(`${K}.device.keepHere`), onThisDevice],
            [t(`${K}.document.keepHere`), inIt],
          ]}
        />
      );
    else if (canKeepHere) act = [t(`${K}.device.keep`), onThisDevice];
    else if (canKeepInIt) act = [t(`${K}.document.keep`), inIt];
    return <KeptLine act={act}>{t(`${K}.kept`)}</KeptLine>;
  }
  const isElsewhere = note === 'file' || note === 'reading';
  const hasIt = inDocument === 'open' || inDocument === 'other';
  if (onDevice === 'ready' && !isElsewhere && (hasIt || inDocument === 'locked'))
    return <KeptLine>{t(`${K}.document.keptOnBoth`)}</KeptLine>;
  const isOffered = onDevice === 'offered' && !!inDocument;
  return (
    <>
      {file && note && note !== 'device' && note !== 'document' && (
        <div className={styles.kept} data-bm-secret-file>
          <span className={styles.file}>
            {fileText(t, name, file, note)}
            {file.path && <HoverHint kind="state" hint={() => file.path ?? null} />}
          </span>
          {file.problem === 'permission' && (
            <NodeActionButton onClick={() => void permitSecretsFile()}>
              {t('tools.bitsmixer.sources.actions.grant')}
            </NodeActionButton>
          )}
        </div>
      )}
      {onDevice && !isElsewhere && !isOffered && <OnDevice name={name} note={onDevice} run={run} />}
      {inDocument && (hasIt || !isElsewhere) && <InDocument note={inDocument} />}
      {/* There is no value yet: the line's place is empty, so the node stays as high once it says something */}
      {!onDevice && !inDocument && !(file && note) && (
        <KeptLine>{isTrusted ? null : t(`${K}.restricted`)}</KeptLine>
      )}
    </>
  );
}

/** What is there in the place of a typed value once it's forgotten */
function forgetText(t: Translate, name: string): string {
  if (isInSecretsFile(name))
    return t(`${K}.env.forgetText`, { file: useSecrets.getState().file?.name });
  if (isOnDevice(name)) return t(`${K}.device.forgetText`);
  const isKept = useSecrets.getState().document[name] === 'other';
  return t(isKept ? `${K}.document.forgetText` : `${K}.forgetText`);
}

function SecretNodeComponent(props: BmNodeProps<SecretNodeModel>) {
  const { node } = props;
  const { id, name, form } = node;
  const { t } = useTranslation();
  const outRef = useRef<HTMLDivElement>(null);
  const loads = useSheetStore(s => s.loads);
  const value = useSecrets(s => s.values[name]);
  const note = useSecrets(s => s.notes[name]);
  const onDevice = useSecrets(s => s.device[name]);
  const inDocument = useSecrets(s => s.document[name]);
  const isTyped = note === 'typed';
  const canKeepHere = useCanKeepOnDevice();
  const isTrusted = useDocStore(s => s.isTrusted);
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
      content: forgetText(t, name),
      buttons: [{ label: t(`${K}.forgetConfirm`), value: true, color: 'danger' }],
      cancel: t('ui.cancel'),
      icon: 'warning',
    });
    if (yes) forgetSecret(name);
  };

  const change = () => setChanging(secret);
  const deviceItems = [];
  if (onDevice === 'offered' && !isSet)
    deviceItems.push({ label: t(`${K}.device.use`), onAction: () => void allowOnDocument(name) });
  else if (onDevice && onDevice !== 'offered' && !isTyped && note !== 'file')
    deviceItems.push({ label: t(`${K}.device.leave`), onAction: () => void leaveOnDocument(name) });
  const canKeep = isSet && inDocument !== 'open' && inDocument !== 'newer';
  const isKept = inDocument === 'open' || inDocument === 'other' || inDocument === 'locked';
  const menuItems = [
    ...(isSet ? [{ label: t(`${K}.${isTyped ? 'change' : 'another'}`), onAction: change }] : []),
    ...(isTyped && canKeepHere
      ? [{ label: t(`${K}.device.keep`), onAction: () => void keepTyped(name) }]
      : []),
    ...(canKeep
      ? [{ label: t(`${K}.document.keep`), onAction: () => void keepInDocument(name) }]
      : []),
    ...(isTyped ? [{ label: t(`${K}.forget`), onAction: () => void forget() }] : []),
    ...deviceItems,
    ...(isKept
      ? [
          { label: t(`${K}.document.take`), onAction: () => void takeOut(name) },
          {
            label: t(`${K}.document.changePassword`),
            onAction: () => void changeDocumentPassword(),
          },
        ]
      : []),
    ...(isTrusted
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
