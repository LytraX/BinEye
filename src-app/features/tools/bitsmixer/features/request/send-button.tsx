/** Send, with its other ways in a menu once other Requests go before or after it; Cancel meanwhile */
import { useTranslation } from 'react-i18next';
import cc from 'classcat';
import {
  SplitButton,
  type SplitButtonItem,
  type SplitButtonLook,
} from '@ui/controls/flat-button/split-button';
import { useOwnerWindow } from '@ui/owner-window';
import { NodeActionButton } from '@/bitsmixer/features/nodes/node-action-button';
import { usePresses } from '@/bitsmixer/stores/presses';
import { useSheetStore } from '@/bitsmixer/stores/sheet-store';
import { cancelSend, isHeldBefore, press } from './press';
import { orderText } from './request-words';
import type { SendPlan } from './send-plan';
import styles from './request.module.scss';

const K = 'tools.bitsmixer.nodes.request';

const looks = ([false, true] as const).map(
  (hasMore): SplitButtonLook => ({
    Button: NodeActionButton,
    classes: {
      split: cc([styles.button, hasMore && styles.hasMore]),
      open: styles.arrowOpen,
      arrow: styles.arrow,
    },
  })
);

export interface SendButtonProps {
  id: string;
  plan: SendPlan;
  /** It, or what was sent with it, is under way */
  isGoing: boolean;
  /** Why it can't be sent by itself */
  off: string | null;
  /** Nothing can be sent here at all */
  isNowhere: boolean;
}

export function SendButton({ id, plan, isGoing, off, isNowhere }: SendButtonProps) {
  const { t } = useTranslation();
  const win = useOwnerWindow();
  const isHeld = usePresses(
    () => plan.start.length > 0 && isHeldBefore(useSheetStore.getState(), id)
  );
  const items: SplitButtonItem[] = [];
  if (plan.followCount)
    items.push({
      key: 'only',
      label: t(`${K}.ways.only`),
      hint: t(`${K}.ways.without`, { names: orderText(plan.follow) }),
      disabled: !!off,
      onClick: () => void press(id, 'only', win),
    });
  if (plan.start.length)
    items.push({
      key: 'start',
      label: t(`${K}.ways.start`),
      hint: orderText(plan.start),
      disabled: isHeld,
      onClick: () => void press(id, 'start', win),
    });
  const hasMore = items.length > 0 && !isNowhere;
  return (
    <SplitButton
      menuLabel={t(`${K}.ways.label`)}
      items={items}
      look={looks[Number(hasMore)]}
      isAlone={isGoing || !hasMore}
    >
      <NodeActionButton
        className={cc([styles.send, isGoing && styles.cancel])}
        disabledReason={isGoing ? null : off}
        data-bm-request-send={id}
        onClick={e => {
          if (!isGoing) void press(id, 'send', win);
          // The second press of a double click is no Cancel
          else if (e.detail < 2) cancelSend(id);
        }}
      >
        {t(`${K}.${isGoing ? 'cancel' : 'send'}`)}
      </NodeActionButton>
    </SplitButton>
  );
}
