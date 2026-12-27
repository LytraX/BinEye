/** What there is to say of values that are given all the same */
import type { OpenDocument } from './document';
import { idOf, type ValueWarning, type Warned } from './output';
import { tell } from './print';
import { say } from './texts';

export function damageWarnings(damaged: ReturnType<OpenDocument['damaged']>): ValueWarning[] {
  return damaged.map(({ isPicture, ...node }) => {
    const key = `tools.bitsmixer.status.${isPicture ? 'damagedPicture' : 'damagedValue'}` as const;
    return { ...node, key, text: say(key) };
  });
}

/** The field a result has them in, or none */
export const warned = (warnings: ValueWarning[]): Warned => (warnings.length ? { warnings } : {});

/** Beside a result in text; `told`: the lines said before, for one that comes again */
export function tellWarnings({ warnings = [] }: Warned, told = new Set<string>()): void {
  for (const warning of warnings) {
    const line = say('cli.output.note', {
      name: warning.name ?? idOf(warning),
      text: warning.text,
    });
    if (!told.has(line)) tell(line);
    told.add(line);
  }
}
