/** How long a frame is waited for: a minimized or covered window, or a locked screen, draws none */
const FRAME_TIMEOUT = 100;

/** Waits for the next frame, where one comes; says whether it did */
export const nextFrame = () =>
  new Promise<boolean>(resolve => {
    requestAnimationFrame(() => resolve(true));
    setTimeout(() => resolve(false), FRAME_TIMEOUT);
  });
