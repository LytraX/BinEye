import React, { useEffect, useRef, useState } from 'react';
import cc from 'classcat';
import { useTranslation } from 'react-i18next';
import {
  CHANNELS,
  channelOn,
  soloChannel,
  switchChannel,
  type Channel,
  type ChannelSet,
} from '@shared/domain/channels';
import { ownerWindowOf } from '@ui/owner-window';
import { HoverHint } from '../hint-tooltip';
import styles from './channel-switches.module.scss';

export interface ChannelSwitchesProps {
  value: ChannelSet;
  /** The control's name, for its accessible label */
  label: string;
  disabled?: boolean;
  /** Narrower, for a view's bar */
  compact?: boolean;
  /** Outlined while a channel is off: what is under it isn't the whole picture */
  marked?: boolean;
  onChange: (value: ChannelSet) => void;
  /**
   * The second click of a double click: `value` takes the place of the first one's change, in its
   * step of undo. False when that isn't the last change any more, and nothing is changed
   */
  onReplace: (value: ChannelSet) => boolean;
}

/** The last click of a series that began on a switch */
interface Click {
  /** Null once a key was pressed after it: the next click is one of its own */
  channel: Channel | null;
  /** What was on before it, and with it */
  before: ChannelSet;
  after: ChannelSet;
  /** It was the second one: the rest of the same quick series changes nothing */
  double?: boolean;
}

/**
 * A picture's four channels as switches in one row. A click switches one; a double click, or Enter,
 * leaves only that one, and brings all of them back when it is the only one. The arrow keys move
 * between the four and Space switches.
 *
 * A click changes the picture at once, as nobody knows yet whether a second one follows: that one
 * then replaces the first one's change.
 */
export function ChannelSwitches({
  value,
  label,
  disabled = false,
  compact = false,
  marked = false,
  onChange,
  onReplace,
}: ChannelSwitchesProps) {
  const { t } = useTranslation();
  const [at, setAt] = useState<Channel>('r');
  const buttons = useRef<Partial<Record<Channel, HTMLButtonElement | null>>>({});
  /** Null once something else was pressed */
  const last = useRef<Click | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!root.current) return;
    const window = ownerWindowOf(root.current);
    const pressed = (e: Event) => {
      const own = Object.values(buttons.current).some(button => button?.contains(e.target as Node));
      if (!own) last.current = null;
    };
    const typed = () => {
      if (last.current) last.current.channel = null;
    };
    window.addEventListener('pointerdown', pressed, true);
    window.addEventListener('keydown', typed, true);
    return () => {
      window.removeEventListener('pointerdown', pressed, true);
      window.removeEventListener('keydown', typed, true);
    };
  }, []);

  const onClick = (channel: Channel, e: React.MouseEvent<HTMLButtonElement>) => {
    setAt(channel);
    // A key's click has no `detail`
    if (e.detail > 1) {
      const first = last.current;
      // A double click on a button that brought these switches under the pointer
      if (!first) return;
      if (first.channel === channel) {
        if (first.double) return;
        if (value === first.after && onReplace(soloChannel(first.before, channel))) {
          first.double = true;
          return;
        }
      }
    }
    const after = switchChannel(value, channel);
    if (e.detail > 0) last.current = { channel, before: value, after };
    onChange(after);
  };

  const onKeyDown = (channel: Channel, e: React.KeyboardEvent) => {
    if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) onChange(soloChannel(value, channel));
      return;
    }
    const step =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? 1
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? -1
          : 0;
    if (!step) return;
    e.preventDefault();
    const next = CHANNELS[CHANNELS.indexOf(channel) + step];
    if (!next) return;
    setAt(next);
    buttons.current[next]?.focus();
  };

  return (
    <div
      ref={root}
      role="group"
      aria-label={label}
      className={cc([
        styles.root,
        compact && styles.compact,
        marked && value !== 'rgba' && styles.marked,
      ])}
      data-bm-channels={value}
    >
      {CHANNELS.map(channel => {
        const on = channelOn(value, channel);
        return (
          <button
            key={channel}
            ref={el => {
              buttons.current[channel] = el;
            }}
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={t(`controls.channels.${channel}`)}
            tabIndex={channel === at ? 0 : -1}
            disabled={disabled}
            className={cc([styles.switch, styles[channel], on && styles.on])}
            onClick={e => onClick(channel, e)}
            onKeyDown={e => onKeyDown(channel, e)}
            data-bm-channel={channel}
          >
            {channel.toUpperCase()}
            {!disabled && <HoverHint kind="help" hint={() => t('controls.channels.hint')} />}
          </button>
        );
      })}
    </div>
  );
}
