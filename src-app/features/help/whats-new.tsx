/**
 * `/help/whats-new`: the released versions of CHANGELOG.md, newest first. The file is bundled with
 * each build, in a chunk that loads when the page opens
 */
import Markdown from 'marked-react';
import { markdownLinkRenderer } from '@ui/markdown-links';
import changelog from '@root/CHANGELOG.md?raw';

/** From the first released version on: the changelog's own notes and *Unreleased* stay out */
export function releasedChanges(text: string): string {
  const first = text.search(/^## \d/m);
  return first === -1 ? '' : text.slice(first);
}

const CHANGES = releasedChanges(changelog);

export default function WhatsNew() {
  return (
    <>
      <h1>What’s new in BinEye</h1>
      <Markdown openLinksInNewTab={false} renderer={markdownLinkRenderer}>
        {CHANGES}
      </Markdown>
    </>
  );
}
