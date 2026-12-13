/** For tests: jsdom's Blob has no text() or arrayBuffer(); importing this gives it both */

function read<T>(blob: Blob, start: (reader: FileReader) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as T);
    reader.onerror = () => reject(new Error('Failed to read the Blob'));
    start(reader);
  });
}

if (!Blob.prototype.text) {
  Blob.prototype.text = function (this: Blob) {
    return read<string>(this, reader => reader.readAsText(this));
  };
}
if (!Blob.prototype.arrayBuffer) {
  Blob.prototype.arrayBuffer = function (this: Blob) {
    return read<ArrayBuffer>(this, reader => reader.readAsArrayBuffer(this));
  };
}

export {};
