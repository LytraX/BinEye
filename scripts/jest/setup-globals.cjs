// jsdom globals the app's dependencies expect but jsdom doesn't provide (react-router uses
// TextEncoder at load). Loaded by jest.config.ts as `setupFiles`, before the test framework.
const util = require('util');

if (typeof globalThis.TextEncoder === 'undefined') {
  globalThis.TextEncoder = util.TextEncoder;
}
if (typeof globalThis.TextDecoder === 'undefined') {
  globalThis.TextDecoder = util.TextDecoder;
}

// jsdom has no canvas: its own getContext reports "not implemented" on the console and gives
// nothing. The app draws nothing without a context; a test that looks at drawing sets its own.
if (typeof globalThis.HTMLCanvasElement !== 'undefined') {
  globalThis.HTMLCanvasElement.prototype.getContext = () => null;
}

// jsdom's own Blob gives its bytes to a FileReader alone
if (typeof globalThis.Blob !== 'undefined') {
  globalThis.Blob.prototype.arrayBuffer ??= function () {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}
