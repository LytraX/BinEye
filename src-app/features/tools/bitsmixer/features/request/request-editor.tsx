/**
 * A Request in the sidebar: its address, then its parameters, sign-in, headers, body and options, one
 * at a time. It writes to the node as it is typed, so the two always show the same.
 */
import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BODY_KINDS,
  BODY_TEXTS,
  editRows,
  LARGEST_MIB,
  LIMIT_SECONDS,
  SIGN_INS,
  signInFields,
  type BodyText,
  type RequestBody,
  type RequestFields,
  type RequestOptions,
  type SignIn,
} from '@shared/tools/bitsmixer/projection/request';
import { editParameters, parametersOf } from '@shared/tools/bitsmixer/projection/request-address';
import { signInHeader, type RowsPort } from '@shared/tools/bitsmixer/projection/request-build';
import { requestSlots } from '@shared/tools/bitsmixer/projection/request-slots';
import { headerNames, headerValues } from '@shared/tools/bitsmixer/request-headers';
import type { RequestNode } from '@shared/tools/bitsmixer/projection/sheet';
import {
  MonitorViewBox,
  type ViewBox,
} from '@features/node-canvas/monitor-sidebar/monitor-view-box';
import { CutHint } from '@ui/controls/hint-tooltip';
import { NumberField } from '@ui/controls/number-field/number-field';
import { Segmented } from '@ui/controls/segmented/segmented';
import {
  useEditorFocus,
  useEditorHere,
  type EditorPlace,
} from '@/bitsmixer/features/input-editor/editor-place';
import { RowChoice, RowSwitch } from '@/bitsmixer/features/tree/row-parts';
import { flushHistory } from '@/bitsmixer/stores/history';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { useFilledAddress } from '@/bitsmixer/features/variables/named-values';
import { AddressField } from './address-field';
import { dropsWire } from './drops-wire';
import { RowsTable, type TableRow } from './rows-table';
import { SendRow } from './send-row';
import { SlotText } from './slot-text';
import { putInSecret, secretsHere } from './use-secret';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request';
const TABS = ['parameters', 'signIn', 'headers', 'body', 'options'] as const;
type Tab = (typeof TABS)[number];

/** The tab that each node was left at, for as long as the page is open */
const lastTab = new Map<string, Tab>();

interface PartProps {
  node: RequestNode;
  isWired: (port: string) => boolean;
  set: (change: Partial<RequestFields>) => void;
}

const Words = ({ children }: { children: ReactNode }) => <p className={styles.words}>{children}</p>;

/** Sign-ins and headers go with the request, also those that a wire brings */
function WiredToo({ port, isWired }: { port: RowsPort } & Pick<PartProps, 'isWired'>) {
  const { t } = useTranslation();
  if (!isWired(port)) return null;
  return <Words>{t(`${K}.rows.wired`, { name: t(`${K}.inputs.${port}`) })}</Words>;
}

function Parameters({ node, isWired, set }: PartProps) {
  const { t } = useTranslation();
  return (
    <>
      {isWired('address') && parametersOf(node).length > 0 && (
        <Words>{t(`${K}.rows.addressWired`)}</Words>
      )}
      <RowsTable
        kind="newParameter"
        rows={parametersOf(node)}
        edit={change => set(editParameters(node, change))}
        useSecret={null}
      />
      <WiredToo port="parameters" isWired={isWired} />
    </>
  );
}

const HEADERS = { names: headerNames, values: headerValues };
const HEADER_NAME = /^[!#$%&'*+.^_`|~\w-]+$/;
const OWN_HEADER = /^(content-length|transfer-encoding|connection)$/i;

function Headers({ node, isWired, set }: PartProps) {
  const { t } = useTranslation();
  const { id, headers } = node;
  const problemOf = ({ name, off }: TableRow) => {
    if (!name || off || requestSlots(name).length) return null;
    if (OWN_HEADER.test(name)) return t(`${K}.rows.ownHeader`);
    return HEADER_NAME.test(name) ? null : t(`${K}.rows.badName`);
  };
  return (
    <>
      <RowsTable
        kind="newHeader"
        rows={headers}
        edit={change => set({ headers: editRows(headers, change) })}
        problemOf={problemOf}
        suggestions={HEADERS}
        useSecret={(at, secret) =>
          putInSecret({
            request: id,
            secret,
            meant: headers[at].name,
            typed: headers[at].value,
            change: value => ({ headers: editRows(headers, { action: 'set', at, value }) }),
          })
        }
      />
      <WiredToo port="headers" isWired={isWired} />
      <WiredToo port="cookies" isWired={isWired} />
    </>
  );
}

const SECRET_FIELDS = ['token', 'password', 'key'] as const;
const LABELS = {
  token: 'token',
  user: 'user',
  password: 'password',
  header: 'header',
  key: 'keyValue',
} as const;

function SignInPart({ node, set, width }: PartProps & { width: number }) {
  const { t } = useTranslation();
  const { id, signIn, headers } = node;
  const { kind } = signIn;
  const with_ = (change: Partial<SignIn>) => ({ signIn: { ...signIn, ...change } });
  const header = signInHeader(signIn);
  const isTwice = headers.some(
    ({ name, off }) => !off && name.toLowerCase() === header?.toLowerCase()
  );
  const fields: readonly (keyof typeof LABELS)[] = signInFields[kind];
  const isPlain = SECRET_FIELDS.some(
    field => fields.includes(field) && signIn[field] && !requestSlots(signIn[field]).length
  );
  return (
    <>
      <Segmented
        label={t(`${K}.signIns.label`)}
        options={SIGN_INS.map(value => ({ value, label: t(`${K}.signIns.${value}`) }))}
        value={kind}
        onChange={value => set(with_({ kind: value }))}
      />
      {kind === 'none' && <Words>{t(`${K}.signIns.nothing`)}</Words>}
      <div className={styles.fields}>
        {fields.map(field => {
          const isSecret = SECRET_FIELDS.some(one => one === field);
          const label = t(`${K}.signIns.${LABELS[field]}`);
          return (
            <div key={`${kind} ${field}`} className={styles.field}>
              <div className={styles.labelRow}>
                <span className={styles.label}>{label}</span>
                {isSecret && (
                  <UseSecret
                    node={node}
                    meant={`${kind === 'key' ? signIn.header : kind} ${kind === 'key' ? '' : field}`}
                    typed={signIn[field]}
                    change={text => with_({ [field]: text })}
                  />
                )}
              </div>
              <SlotText
                data={{ 'data-bm-request-sign-in': field }}
                text={signIn[field]}
                label={label}
                most={4}
                width={width}
                dropsWire={text => dropsWire(id, () => with_({ [field]: text }))}
                onChange={text => set(with_({ [field]: text }))}
              />
            </div>
          );
        })}
      </div>
      {header && (
        <Words>
          {t(`${K}.signIns.${isTwice ? 'twice' : 'sends'}`, { name: header })}
          {isPlain && <br />}
          {isPlain && t(`${K}.signIns.plain`)}
        </Words>
      )}
    </>
  );
}

const NEW = ' new';

/** Beside a field's name: the Secrets of the sheet, and a new one */
function UseSecret({
  node,
  meant,
  typed,
  change,
}: {
  node: RequestNode;
  meant: string;
  typed: string;
  change: (text: string) => Partial<RequestFields>;
}) {
  const { t } = useTranslation();
  const secrets = secretsHere();
  return (
    <RowChoice
      label={t(`${K}.rows.secret`)}
      choices={[
        ...secrets.map(({ id, name }) => ({ value: id, label: name })),
        { value: NEW, label: t(`${K}.rows.newSecret`) },
      ]}
      current={null}
      data="request-secret"
      onPick={picked =>
        putInSecret({
          request: node.id,
          secret: secrets.find(({ id }) => id === picked),
          meant,
          typed: requestSlots(typed).length ? '' : typed,
          change,
        })
      }
    />
  );
}

const TEXT_KINDS: readonly BodyText[] = ['json', 'xml', 'html', 'text'];

function BodyPart({ node, isWired, set }: PartProps) {
  const { t } = useTranslation();
  const { id, body } = node;
  const with_ = (change: Partial<RequestBody>) => ({ body: { ...body, ...change } });
  const fromWire = isWired('body');
  const kind = fromWire ? 'bytes' : body.kind;
  return (
    <>
      <div className={styles.kinds}>
        <Segmented
          label={t(`${K}.bodies.label`)}
          options={BODY_KINDS.map(value => ({
            value,
            label: t(`${K}.bodies.${value}`),
            off: fromWire && value !== 'bytes',
          }))}
          value={kind}
          onChange={value => set(with_({ kind: value }))}
        />
        {kind === 'text' && (
          <RowChoice
            label={t(`${K}.bodies.kinds.${body.textAs}`)}
            choices={TEXT_KINDS.map(value => ({
              value,
              label: t(`${K}.bodies.kinds.${value}`),
              detail: BODY_TEXTS[value],
            }))}
            current={body.textAs}
            ariaLabel={`${t(`${K}.bodies.textAs`)}: ${t(`${K}.bodies.kinds.${body.textAs}`)}`}
            data="request-body-kind"
            onPick={value => set(with_({ textAs: value }))}
          />
        )}
      </div>
      {kind === 'none' && <Words>{t(`${K}.bodies.nothing`)}</Words>}
      {kind === 'bytes' && <Words>{t(`${K}.bodies.${fromWire ? 'fromWire' : 'noWire'}`)}</Words>}
      {kind === 'text' && (
        <SlotText
          data={{ 'data-bm-request-body': id }}
          lines
          text={body.text}
          label={t(`${K}.bodies.label`)}
          placeholder={t(`${K}.bodies.placeholder`)}
          fills
          dropsWire={text => dropsWire(id, () => with_({ text }))}
          onChange={text => set(with_({ text }))}
        />
      )}
      {kind === 'form' && (
        <RowsTable
          kind="newField"
          rows={body.form}
          edit={change => set(with_({ form: editRows(body.form, change) }))}
          useSecret={(at, secret) =>
            putInSecret({
              request: id,
              secret,
              meant: body.form[at].name,
              typed: body.form[at].value,
              change: value => with_({ form: editRows(body.form, { action: 'set', at, value }) }),
            })
          }
        />
      )}
      {!fromWire && <WiredToo port="fields" isWired={isWired} />}
    </>
  );
}

function Options({ node, set }: PartProps) {
  const { t } = useTranslation();
  const { options } = node;
  const change = (part: Partial<RequestOptions>) => {
    set({ options: { ...options, ...part } });
    flushHistory();
  };
  const number = (
    key: 'limit' | 'largest',
    unit: 'limitUnit' | 'largestUnit',
    { min, max }: { min: number; max: number }
  ) => (
    <div className={styles.option}>
      <span className={styles.label}>{t(`${K}.options.${key}`)}</span>
      <NumberField
        className={styles.number}
        value={options[key]}
        min={min}
        max={max}
        label={t(`${K}.options.${key}`)}
        onChange={value => value !== null && change({ [key]: value })}
      />
      <span className={styles.unit}>{t(`${K}.options.${unit}`)}</span>
    </div>
  );
  return (
    <div className={styles.options}>
      <div className={styles.option}>
        <span className={styles.label}>{t(`${K}.options.follow`)}</span>
        <RowSwitch
          on={options.follow}
          label={t(`${K}.options.follow`)}
          word=""
          onChange={follow => change({ follow })}
        />
        {!options.follow && (
          <span className={`${styles.unit} ${styles.note}`}>{t(`${K}.options.followNote`)}</span>
        )}
      </div>
      {number('limit', 'limitUnit', LIMIT_SECONDS)}
      {number('largest', 'largestUnit', LARGEST_MIB)}
      <div className={styles.option}>
        <span className={styles.label}>{t(`${K}.options.save`)}</span>
        <RowSwitch
          on={options.save}
          label={t(`${K}.options.save`)}
          word=""
          onChange={save => change({ save })}
        />
      </div>
    </div>
  );
}

const counted = (rows: readonly TableRow[]): string | undefined => {
  const count = rows.filter(({ name, off }) => name && !off).length;
  return count ? String(count) : undefined;
};

function Editor({ node, place, box }: { node: RequestNode; place: EditorPlace; box: ViewBox }) {
  const { t } = useTranslation();
  const { id } = node;
  const area = useRef<HTMLTextAreaElement>(null);
  const [tab, setTab] = useState<Tab>(() => lastTab.get(id) ?? 'parameters');
  const edges = useSheetStore(s => s.edges);
  const isWired = (port: string) => edges.some(e => e.to.node === id && e.to.port === port);
  const filled = useFilledAddress(node);
  useEditorHere(id, place);
  useEditorFocus(id, place, () => area.current);
  const part: PartProps = {
    node,
    isWired,
    set: change => useSheetStore.getState().editRequest(id, change),
  };
  const notes: Partial<Record<Tab, string>> = {
    parameters: counted(parametersOf(node)),
    headers: counted(node.headers),
    ...(node.signIn.kind !== 'none' && { signIn: '•' }),
    ...((node.body.kind !== 'none' || isWired('body')) && { body: '•' }),
  };
  return (
    <div className={styles.editor} style={{ height: box.height }} data-bm-request-editor={id}>
      <AddressField
        node={node}
        isWired={isWired('address')}
        most={6}
        width={box.width}
        areaRef={area}
      />
      {filled && !isWired('address') && (
        <div className={styles.filled} data-bm-request-filled>
          {filled}
          <CutHint text={() => filled} />
        </div>
      )}
      <Segmented
        fills
        label={t('tools.bitsmixer.sidebar.edit')}
        options={TABS.map(value => ({ value, label: t(`${K}.tabs.${value}`), note: notes[value] }))}
        value={tab}
        onChange={value => {
          lastTab.set(id, value);
          setTab(value);
        }}
      />
      <div className={styles.pane} data-bm-request-pane={tab}>
        {tab === 'parameters' && <Parameters {...part} />}
        {tab === 'signIn' && <SignInPart {...part} width={box.width} />}
        {tab === 'headers' && <Headers {...part} />}
        {tab === 'body' && <BodyPart {...part} />}
        {tab === 'options' && <Options {...part} />}
      </div>
      <SendRow node={node} />
    </div>
  );
}

export function RequestTab({ node, place }: { node: RequestNode; place: EditorPlace }) {
  return (
    <MonitorViewBox id={node.id} kind={node.kind} wired fitsBar={false}>
      {box => <Editor key={node.id} node={node} place={place} box={box} />}
    </MonitorViewBox>
  );
}
