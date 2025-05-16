declare global {
  interface Window {
    startLongTask(callbackName: string): void;
  }
}


let counter = 0;

/**
 * Kick off the C++ long task.
 * @param {(pct: number) => void} onProgress
 * @returns {Promise<void>}
 */
export function startLongTaskAsync(onProgress: (pct: number) => void): Promise<void> {
  return new Promise((resolve) => {
    const cbName = `__lt_cb_${Date.now()}_${counter++}`;

    // install a one‐time callback that deletes itself
    window[cbName] = (pct) => {
      try {
        console.log(`Long task progress: ${pct}%`);
        onProgress(pct);
      } finally {
        if (pct >= 100) {
          // resolve & cleanup
          resolve();
          delete window[cbName];
        }
      }
    };

    // trigger the C++ task
    window.startLongTask(cbName);
  });
}
