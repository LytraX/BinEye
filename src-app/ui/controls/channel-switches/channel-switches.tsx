import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { ownerWindowOf, type OwnerWindow } from '@ui/owner-window';
import { HoverHint } from '../hint-tooltip';
import styles from './channel-switches.module.scss';

/** How long a click waits for a second one before its change goes out, in ms */
export const DOUBLE_CLICK_WAIT = 250;

export interface ChannelSwitchesProps {
  value: ChannelSet;
  /** The control's name, for its accessible label */
  label: string;
  disabled?: boolean;
  /** Narrower, for a view's bar */
  compact?: boolean;
  /** Outlined while a channel is off: what is under it isn't the whole picture */
  marked?: boolean;
  /**
   * `again`: it takes the place of the change just before it, the first click of a slow double
   * click
   */
  onChange: (value: ChannelSet, again: boolean) => void;
}

interface Click {
  channel: Channel;
  /** What was on before it */
  before: ChannelSet;
  /** It was the second one: the rest of the same quick series changes nothing */
  double?: boolean;
}

interface Waiting {
  window: OwnerWindow;
  timer: number;
  commit: () => void;
  /** A press or a key elsewhere: the change goes out before what they do */
  outside: (e: Event) => void;
}

/**
 * A picture's four channels as switches in one row. A click switches one; a double click, or Enter,
 * leaves only that one, and brings all of them back when it is the only one. The arrow keys move
 * between the four and Space switches.
 *
 * A click shows at once, and its change goes out when no second click followed, so a double click is
 * one change.
 */
export function ChannelSwitches({
  value,
  label,
  disabled = false,
  compact = false,
  marked = false,
  onChange,
}: ChannelSwitchesProps) {
  const { t } = useTranslation();
  const [shown, setShown] = useState<ChannelSet | null>(null);
  const [at, setAt] = useState<Channel>('r');
  const buttons = useRef<Partial<Record<Channel, HTMLButtonElement | null>>>({});
  const now = useRef(value);
  const change = useRef(onChange);
  const waiting = useRef<Waiting | null>(null);
  /** The last click here; null once something else was pressed */
  const last = useRef<Click | null>(null);
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    now.current = value;
    change.current = onChange;
  });

  const stopWaiting = useCallback(() => {
    const held = waiting.current;
    if (!held) return;
    waiting.current = null;
    held.window.clearTimeout(held.timer);
    held.window.removeEventListener('pointerdown', held.outside, true);
    held.window.removeEventListener('keydown', held.outside, true);
  }, []);

  const send = useCallback(
    (next: ChannelSet, again = false) => {
      stopWaiting();
      setShown(null);
      now.current = next;
      change.current(next, again);
    },
    [stopWaiting]
  );

  useEffect(() => () => waiting.current?.commit(), []);

  useEffect(() => {
    if (!root.current) return;
    const window = ownerWindowOf(root.current);
    const pressed = (e: Event) => {
      const own = Object.values(buttons.current).some(button => button?.contains(e.target as Node));
      if (!own) last.current = null;
    };
    window.addEventListener('pointerdown', pressed, true);
    return () => window.removeEventListener('pointerdown', pressed, true);
  }, []);

  const onClick = (channel: Channel, e: React.MouseEvent<HTMLButtonElement>) => {
    setAt(channel);
    // A key's click: there is no second one to wait for
    if (e.detail === 0) {
      last.current = null;
      waiting.current?.commit();
      send(switchChannel(now.current, channel));
      return;
    }
    const first = last.current;
    // A double click on a button that brought these switches under the pointer
    if (e.detail > 1 && !first) return;
    if (e.detail > 1 && first?.channel === channel) {
      if (first.double) return;
      last.current = { ...first, double: true };
      send(soloChannel(first.before, channel), !waiting.current);
      return;
    }
    waiting.current?.commit();
    const before = now.current;
    const next = switchChannel(before, channel);
    last.current = { channel, before };
    setShown(next);
    const window = ownerWindowOf(e.currentTarget);
    const button = e.currentTarget;
    const commit = () => send(next);
    const outside = (event: Event) => {
      if (event.type === 'pointerdown' && button.contains(event.target as Node)) return;
      commit();
    };
    waiting.current = {
      window,
      timer: window.setTimeout(commit, DOUBLE_CLICK_WAIT),
      commit,
      outside,
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', outside, true);
  };

  const onKeyDown = (channel: Channel, e: React.KeyboardEvent) => {
    if (disabled || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!e.repeat) send(soloChannel(now.current, channel));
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

  const set = shown ?? value;
  return (
    <div
      ref={root}
      role="group"
      aria-label={label}
      className={cc([
        styles.root,
        compact && styles.compact,
        marked && set !== 'rgba' && styles.marked,
      ])}
      data-bm-channels={set}
    >
      {CHANNELS.map(channel => {
        const on = channelOn(set, channel);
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
            {!disabled && <HoverHint hint={() => t('controls.channels.hint')} />}
          </button>
        );
      })}
    </div>
  );
}
