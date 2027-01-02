/** A question in the app's dialog that is answered by typing, and stays until that is taken */
import { useEffect, useState } from 'react';
import Box from '@mui/joy/Box';
import FormControl from '@mui/joy/FormControl';
import FormLabel from '@mui/joy/FormLabel';
import Link from '@mui/joy/Link';
import Typography from '@mui/joy/Typography';
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { confirmDialog, useDialogStore } from '@shared/ui/dialog-system/store';
import { DialogField } from '@ui/controls/dialog-field/dialog-field';
import { NewPasswordField } from '@features/passwords/new-password-field';
import { SettingSwitch } from '@ui/settings-page/setting-switch';
import { focusedWindow } from '@ui/owner-window';

interface AskedField<Name extends string> {
  name: Name;
  label: string;
  /** What it starts with; none without it */
  text?: string;
  isSecret?: boolean;
  lines?: boolean;
  /** One can be made here: `also` are the fields that it's filled into besides */
  generates?: { also?: readonly Name[]; atStart?: boolean };
}

/** What is wrong with what was typed, and in which field */
export interface FieldProblem<Name extends string> {
  field: Name;
  text: string;
}

interface AskFieldsConfig<Name extends string> {
  title: string;
  about?: string;
  fields: readonly AskedField<Name>[];
  /** A switch under the fields */
  choice?: { label: string; isOn: boolean };
  note?: string;
  /** Another way out, under the fields: the dialog closes, unanswered, and this is heard of */
  other?: { label: string; onChoose: () => void };
  confirm: string;
  /** The work of the main button, once all fields have a text; a problem keeps the dialog */
  run: (
    typed: Record<Name, string>,
    isOn: boolean,
    signal: AbortSignal
  ) => Promise<FieldProblem<Name> | null>;
}

interface Shown<Name extends string> {
  typed: Record<Name, string>;
  isOn: boolean;
  show: (problem: FieldProblem<Name>) => void;
}

function Fields<Name extends string>({
  config,
  shown,
}: {
  config: AskFieldsConfig<Name>;
  shown: Shown<Name>;
}) {
  const [typed, setTyped] = useState(shown.typed);
  const [isOn, setOn] = useState(shown.isOn);
  const [problem, setProblem] = useState<FieldProblem<Name> | null>(null);
  const isRunning = useDialogStore(s => s.isLoading);
  const isReady = config.fields.every(({ name }) => typed[name] !== '');
  useEffect(() => {
    shown.show = setProblem;
  }, [shown]);
  useEffect(() => {
    useDialogStore.setState({ confirmButtonProps: { disabled: !isReady } });
  }, [isReady]);
  const fill = (text: string, names: readonly Name[]) => {
    shown.typed = { ...shown.typed };
    for (const name of names) shown.typed[name] = text;
    setTyped(shown.typed);
    setProblem(null);
  };
  // Joy's dialog gives a level inside it the dialog's own size
  const line = (text: string) => (
    <Typography
      level="body-sm"
      fontSize="sm"
      textColor="text.tertiary"
      sx={{ whiteSpace: 'pre-line' }}
    >
      {text}
    </Typography>
  );
  return (
    <Box sx={{ display: 'grid', gap: 2, width: 380, maxWidth: '100%', mt: 0.5 }}>
      {config.about && line(config.about)}
      {config.fields.map(({ name, text: _start, generates, isSecret, ...rest }, at) => {
        const field = {
          ...rest,
          value: typed[name],
          autoFocus: at === 0,
          readOnly: isRunning,
          problem: problem?.field === name ? problem.text : null,
          onChange: (text: string) => fill(text, [name]),
          onEnter: () => void confirmDialog(),
        };
        return generates ? (
          <NewPasswordField
            key={name}
            {...field}
            startsMade={generates.atStart}
            onMade={text => fill(text, [name, ...(generates.also ?? [])])}
          />
        ) : (
          <DialogField key={name} {...field} isSecret={isSecret} />
        );
      })}
      {config.choice && (
        <FormControl orientation="horizontal" sx={{ justifyContent: 'space-between', gap: 2 }}>
          <FormLabel>{config.choice.label}</FormLabel>
          <SettingSwitch
            checked={isOn}
            label={config.choice.label}
            disabled={isRunning}
            onChange={checked => {
              shown.isOn = checked;
              setOn(checked);
            }}
          />
        </FormControl>
      )}
      {config.note && line(config.note)}
      {config.other && (
        <Link
          component="button"
          type="button"
          level="body-sm"
          fontSize="sm"
          textColor="text.secondary"
          underline="always"
          disabled={isRunning}
          onClick={() => {
            config.other?.onChoose();
            useDialogStore.getState().closeDialog();
          }}
          sx={{ justifySelf: 'start' }}
        >
          {config.other.label}
        </Link>
      )}
    </Box>
  );
}

/** Whether it was answered, and the answer taken */
export async function askFields<Name extends string>(
  config: AskFieldsConfig<Name>
): Promise<boolean> {
  const start = Object.fromEntries(config.fields.map(({ name, text = '' }) => [name, text]));
  const shown: Shown<Name> = {
    typed: start as Record<Name, string>,
    isOn: config.choice?.isOn ?? false,
    show: () => undefined,
  };
  const answer = await ask({
    title: config.title,
    content: <Fields config={config} shown={shown} />,
    buttons: [{ label: config.confirm, value: true }],
    cancel: i18n.t('ui.cancel'),
    window: focusedWindow(),
    running: async signal => {
      const problem = await config.run(shown.typed, shown.isOn, signal);
      if (!problem) return;
      shown.show(problem);
      return false;
    },
  });
  return answer === true;
}
