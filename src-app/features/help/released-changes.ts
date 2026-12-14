/** A version of the changelog, or a part of one (*Added*, *Fixed*); ids are the headings' anchors */
export interface ChangelogPart {
  id: string;
  title: string;
  /** The Markdown under the heading, up to the next one */
  text: string;
}

export interface ChangelogVersion extends ChangelogPart {
  /** `4.2.0` of `4.2.0 – 2026-11-12` */
  name: string;
  parts: ChangelogPart[];
}

/** A text cut at its headings: what comes before the first, then each title with its text */
function cutAt(heading: RegExp, text: string): [string, [string, string][]] {
  const [before, ...rest] = text.split(heading);
  const parts: [string, string][] = [];
  for (let i = 0; i < rest.length; i += 2) parts.push([rest[i].trim(), rest[i + 1].trim()]);
  return [before.trim(), parts];
}

/** The released versions, newest first: the changelog's own notes and *Unreleased* stay out */
export function releasedChanges(changelog: string): ChangelogVersion[] {
  const [, versions] = cutAt(/^## (.+)$/m, changelog.replace(/\r\n/g, '\n'));
  return versions
    .filter(([title]) => /^\d/.test(title))
    .map(([title, body]) => {
      const [text, parts] = cutAt(/^### (.+)$/m, body);
      const id = `v${title.split(' ')[0]}`;
      return {
        id,
        title,
        name: title.replace(/ [–-] \d{4}-\d{2}-\d{2}$/, ''),
        text,
        parts: parts.map(([part, partText]) => ({
          id: `${id}-${part.toLowerCase().replace(/\W+/g, '-')}`,
          title: part,
          text: partText,
        })),
      };
    });
}
