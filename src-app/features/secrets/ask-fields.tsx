/** A question in the app's dialog that is answered by typing, and stays until the answer is taken */
import { useEffect, useState } from 'react';
import Box from '@mui/joy/Box';
import Typography from '@mui/joy/Typography';
import i18n from 'i18next';
import { ask } from '@shared/ui/dialog-system/ask';
import { confirmDialog, useDialogStore } from '@shared/ui/dialog-system/store';
import { DialogField } from '@ui/controls/dialog-field/dialog-field';

interface AskedField<Name extends string> {
  name: Name;
  label: string;
  isSecret?: boolean;
  lines?: boolean;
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
  note?: string;
  confirm: string;
  /** The work of the main button, once all fields have a text; a problem keeps the dialog */
  run: (typed: Record<Name, string>) => Promise<FieldProblem<Name> | null>;
}

interface Shown<Name extends string> {
  typed: Record<Name, string>;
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
  const [problem, setProblem] = useState<FieldProblem<Name> | null>(null);
  const isRunning = useDialogStore(s => s.isLoading);
  const isReady = config.fields.every(({ name }) => typed[name] !== '');
  useEffect(() => {
    shown.show = setProblem;
  }, [shown]);
  useEffect(() => {
    useDialogStore.setState({ confirmButtonProps: { disabled: !isReady } });
  }, [isReady]);
  // Joy's dialog gives a level inside it the dialog's own size
  const line = (text: string) => (
    <Typography level="body-sm" fontSize="sm" textColor="text.tertiary">
      {text}
    </Typography>
  );
  return (
    <Box sx={{ display: 'grid', gap: 2, width: 380, maxWidth: '100%', mt: 0.5 }}>
      {config.about && line(config.about)}
      {config.fields.map(({ name, ...field }, at) => (
        <DialogField
          key={name}
          {...field}
          value={typed[name]}
          autoFocus={at === 0}
          readOnly={isRunning}
          problem={problem?.field === name ? problem.text : null}
          onChange={text => {
            shown.typed = { ...typed, [name]: text };
            setTyped(shown.typed);
            setProblem(null);
          }}
          onEnter={() => void confirmDialog()}
        />
      ))}
      {config.note && line(config.note)}
    </Box>
  );
}

/** Whether it was answered, and the answer taken */
export async function askFields<Name extends string>(
  config: AskFieldsConfig<Name>
): Promise<boolean> {
  const empty = Object.fromEntries(config.fields.map(({ name }) => [name, '']));
  const shown: Shown<Name> = {
    typed: empty as Record<Name, string>,
    show: () => undefined,
  };
  const answer = await ask({
    title: config.title,
    content: <Fields config={config} shown={shown} />,
    buttons: [{ label: config.confirm, value: true }],
    cancel: i18n.t('ui.cancel'),
    running: async () => {
      const problem = await config.run(shown.typed);
      if (!problem) return;
      shown.show(problem);
      return false;
    },
  });
  return answer === true;
}
