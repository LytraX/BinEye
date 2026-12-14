export interface NavHeading {
  id: string;
  text: string;
  headings?: NavHeading[];
}

/** How far under the page's top a heading counts as the one being read */
const READING_LINE = 72;

/** The last heading over the reading line; at the page's end the last one of all */
export function currentHeading(page: HTMLElement, headings: NavHeading[]): string {
  const ids = headings.flatMap(h => [h.id, ...(h.headings ?? []).map(inside => inside.id)]);
  const scrolls = page.scrollHeight > page.clientHeight;
  if (scrolls && page.scrollTop + page.clientHeight >= page.scrollHeight - 1)
    return ids.at(-1) ?? '';
  const line = page.getBoundingClientRect().top + READING_LINE;
  let current = ids[0] ?? '';
  for (const id of ids) {
    const heading = page.querySelector(`[id="${id}"]`);
    if (!heading || heading.getBoundingClientRect().top > line) break;
    current = id;
  }
  return current;
}
