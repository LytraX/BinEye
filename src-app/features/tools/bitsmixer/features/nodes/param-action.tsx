import { useTranslation } from 'react-i18next';
import { EdgeChip } from '@ui/controls/edge-frame/edge-frame';
import type { OpParam } from '@shared/tools/bitsmixer/op-spec';

type Action = NonNullable<OpParam['action']>;

const fill: Record<Action, () => string> = {
  now: () => new Date().toISOString(),
};

/** Run a page action on click and pass its result through the regular parameter setter. */
export function ParamAction({
  action,
  disabled,
  onFill,
}: {
  action: Action;
  disabled: boolean;
  onFill: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <EdgeChip
      verbatim
      disabled={disabled}
      onClick={() => onFill(fill[action]())}
      data-bm-action={action}
    >
      {t(`tools.bitsmixer.paramActions.${action}`)}
    </EdgeChip>
  );
}
