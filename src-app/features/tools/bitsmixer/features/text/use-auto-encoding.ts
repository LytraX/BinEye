/**
 * A Text view's Auto (UI.md, "The Text view's Auto"): the encoding the engine's Detect
 * encoding names for the bytes shown, read from the hidden op the page adds on them
 * (projection/hidden-ids.ts, `textDetectId`: the same code as the Detect encoding op and Decode text's
 * Detect, on the first 64 KiB only). Its Encoding and its internal Found are read, again whenever
 * the value changes (its key); scrolling asks nothing. Never its Candidates: that record shares the
 * whole input, and reading it would read all of a 1 GiB file.
 *
 * The answer is the detector's, nothing guessed past it:
 * - **detected:** the encoding it names, when this view can decode it;
 * - **nothing detected:** Found is false (the detector's own "no encoding reads it as text":
 *   errors in every reading, or control characters, a binary): UTF-8, said in words;
 * - **an encoding this view can't decode** (a newer engine's): UTF-8, said in words, with its id.
 *
 * The encoding read is also given to the sheet's page state (`usePinDrafts.detected`), so the
 * view's line index counts in its units.
 */
import { useEffect, useState } from 'react';
import { encodingOf } from '@shared/tools/bitsmixer/encodings/encodings';
import { BmError } from '@shared/tools/bitsmixer/client/errors';
import { textDetectId } from '@shared/tools/bitsmixer/projection/hidden-ids';
import { runtime } from '@/bitsmixer/engine/runtime';
import { useEngineStore } from '@/bitsmixer/stores/engine-store';
import { isVersionViewKey, usePinDrafts } from '@/bitsmixer/stores/pin-drafts';
import { pageStateKey } from '@/bitsmixer/stores/open-chain';

export type AutoEncoding =
  /** Not answered yet: nothing is laid out, so the view never shows one reading, then another */
  | { state: 'pending' }
  /** The detector's encoding, one this view decodes */
  | { state: 'detected'; id: string }
  /** No encoding: UTF-8 */
  | { state: 'nothing' }
  /** An encoding this view can't decode: UTF-8 */
  | { state: 'unreadable'; id: string };

/** What Auto reads the bytes in, from the detector's Found and Encoding */
export function autoFrom(found: boolean, encoding: string): AutoEncoding {
  if (!found) return { state: 'nothing' };
  const e = encodingOf(encoding);
  return e ? { state: 'detected', id: e.id } : { state: 'unreadable', id: encoding };
}

/** The encoding Auto reads the bytes in: the one detected, else UTF-8 */
export function autoEncodingId(auto: AutoEncoding): string {
  return auto.state === 'detected' ? auto.id : 'utf-8';
}

const PRIORITY = 9;
const RETRIES = 20;
const RETRY_MS = 100;

/**
 * An error that's no answer yet: the request is asked again. The engine may get the request before
 * the sync has given it the hidden op or its wire (the view asks only when its input is wired)
 */
function again(e: BmError): boolean {
  return (
    e.code === 'stale' ||
    e.code === 'cancelled' ||
    e.key === 'engine.errors.graphUnknownNode' ||
    e.key === 'engine.errors.inputMissing'
  );
}

/**
 * How many views of a monitor (on the canvas, in the sidebar) read its detection, by page state
 * key: the encoding found is cleared when the last one goes
 */
const viewsOf = new Map<string, number>();

/**
 * `on`: the view is on Auto and shows bytes. `kept`: what the page keeps for the projection (the
 * encoding its hidden ops read in; the Diff monitor keeps "binary" when nothing reads the bytes)
 */
export function useAutoEncoding(
  monitor: string,
  on: boolean,
  kept: (auto: AutoEncoding) => string = autoEncodingId,
  /** Nothing new is asked while paused: what's been detected is kept for when it's shown again */
  paused = false
): AutoEncoding {
  const id = textDetectId(monitor);
  const live = useEngineStore(s => (on ? s.keys[id] : undefined));
  // The value's key as of the last time this view was shown: a change while paused is read then
  const [key, setKey] = useState(live);
  if (!paused && key !== live) setKey(live);
  const [auto, setAuto] = useState<AutoEncoding>({ state: 'pending' });

  useEffect(() => {
    if (!on) {
      setAuto({ state: 'pending' });
      return;
    }
    let gone = false;
    void runtime.ensureClient().then(async client => {
      // A request asked before the engine has the hidden op, or one an edit made stale (a new
      // value) or cancelled, is asked again; a few times at most
      for (let tries = 0; tries < RETRIES && !gone; tries++) {
        try {
          const found = await client.request(id, 'found', 0, 8, { priority: PRIORITY }).result;
          const enc = await client.request(id, 'encoding', 0, 64, { priority: PRIORITY }).result;
          if (gone) return;
          setAuto(autoFrom(found.bytes[0] === 1, new TextDecoder().decode(enc.bytes)));
          return;
        } catch (e) {
          if (e instanceof BmError && again(e)) {
            await new Promise(r => setTimeout(r, RETRY_MS));
            continue;
          }
          break;
        }
      }
      // No answer (the value failed upstream): UTF-8, as for nothing detected
      if (!gone) setAuto({ state: 'nothing' });
    });
    return () => {
      gone = true;
    };
  }, [id, key, on]);

  // The line index counts in the encoding read. Inside a definition it's the version's, kept for
  // the session while the level isn't shown (the engine's definition stays as it is), and kept
  // while detecting again (the same bytes detect the same)
  const stateKey = pageStateKey(monitor);
  const versions = isVersionViewKey(stateKey);
  // Counted before the write below runs, so a view opening second sees the first
  useEffect(() => {
    viewsOf.set(stateKey, (viewsOf.get(stateKey) ?? 0) + 1);
    return () => {
      const left = (viewsOf.get(stateKey) ?? 1) - 1;
      if (left > 0) {
        viewsOf.set(stateKey, left);
        return;
      }
      viewsOf.delete(stateKey);
      if (!versions) usePinDrafts.getState().setDetected(stateKey, null);
    };
  }, [stateKey, versions]);
  useEffect(() => {
    // A second view of the monitor still asking leaves the first one's answer in place
    if (on && auto.state === 'pending' && (viewsOf.get(stateKey) ?? 0) > 1) return;
    writeDetected(monitor, on, auto, kept);
  }, [monitor, stateKey, on, auto, kept]);

  return auto;
}

/**
 * The encoding Auto found, kept for the monitor's line index. Its key is read when it's written:
 * an edit just made moved the view to the version that edit made, and the detection goes there
 */
export function writeDetected(
  monitor: string,
  on: boolean,
  auto: AutoEncoding,
  kept: (auto: AutoEncoding) => string = autoEncodingId
): void {
  const key = pageStateKey(monitor);
  if (isVersionViewKey(key) && on && auto.state === 'pending') return;
  usePinDrafts.getState().setDetected(key, on && auto.state !== 'pending' ? kept(auto) : null);
}
