/**
 * Requests to the VS Code extension (`@shared/tools/words/vscode/protocol`): each carries a `requestId`
 * that its answer repeats. The host's listener (`host.ts`) hands every message to
 * `handleExtensionResponse`, which settles the matching request. A protocol mismatch rejects the
 * pending requests and every later one. No store imports, like `channel.ts`.
 * Spec: docs/en/architecture/HOST.md#requests.
 */
import {
  ExtensionResponseMessage,
  isPickSaveFileResultMessage,
  isWriteSaveFileResultMessage,
  PickSaveFileMessage,
  PickSaveFileResultMessage,
  WebviewRequestMessage,
  WriteSaveFileResultMessage,
} from '@shared/tools/words/vscode/protocol';
import { postToExtension } from './channel';

/** How long a write may take before the request fails */
export const WRITE_TIMEOUT_MS = 60_000;

interface PendingRequest {
  accepts: (value: unknown) => boolean;
  resolve: (response: ExtensionResponseMessage) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/** A request before it gets its `requestId` */
type NewRequest = WebviewRequestMessage extends infer M
  ? M extends WebviewRequestMessage
    ? Omit<M, 'requestId'>
    : never
  : never;

const pending = new Map<string, PendingRequest>();
let nextRequestId = 1;

/** Set once requests can't be answered any more (a protocol mismatch): the reason */
let closedReason: string | null = null;

/**
 * Post `message` with a new `requestId` and resolve to the answer `accepts` recognizes.
 * `timeoutMs`: reject when no answer came in time; none waits as long as it takes (a dialog).
 */
function sendRequest<R extends ExtensionResponseMessage>(
  message: NewRequest,
  accepts: (value: unknown) => value is R,
  timeoutMs?: number
): Promise<R> {
  if (closedReason !== null) {
    return Promise.reject(new Error(closedReason));
  }

  const requestId = String(nextRequestId++);

  return new Promise<R>((resolve, reject) => {
    const request: PendingRequest = {
      accepts,
      resolve: response => resolve(response as R),
      reject,
    };
    if (timeoutMs !== undefined) {
      request.timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error(`The extension did not answer in ${timeoutMs / 1000} s`));
      }, timeoutMs);
    }
    pending.set(requestId, request);
    postToExtension({ ...message, requestId } as WebviewRequestMessage);
  });
}

/**
 * Settle the request an extension message answers. True when it was an answer to a pending
 * request (of the right type); anything else is left to the caller.
 */
export function handleExtensionResponse(data: unknown): boolean {
  if (!isPickSaveFileResultMessage(data) && !isWriteSaveFileResultMessage(data)) return false;

  const request = pending.get(data.requestId);
  if (!request?.accepts(data)) return false;

  pending.delete(data.requestId);
  clearTimeout(request.timer);
  request.resolve(data);
  return true;
}

/** Reject every pending request and every later one with `reason` (a protocol mismatch) */
export function closeRequests(reason: string): void {
  closedReason = reason;
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(new Error(reason));
  }
  pending.clear();
}

/** The extension's save dialog. No timeout: the user may leave it open. */
export function requestPickSaveFile(
  suggestedName: string,
  filter: PickSaveFileMessage['filter']
): Promise<PickSaveFileResultMessage> {
  return sendRequest({ type: 'pickSaveFile', suggestedName, filter }, isPickSaveFileResultMessage);
}

/** Write `bytes` to the file a `pickSaveFile` returned the `token` of */
export function requestWriteSaveFile(
  token: string,
  bytes: Uint8Array
): Promise<WriteSaveFileResultMessage> {
  return sendRequest(
    { type: 'writeSaveFile', token, bytes },
    isWriteSaveFileResultMessage,
    WRITE_TIMEOUT_MS
  );
}
