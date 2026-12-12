/** What tells a picked File from another */
export function webFileStamp(file: File): string {
  return `${file.size}:${file.lastModified}`;
}
