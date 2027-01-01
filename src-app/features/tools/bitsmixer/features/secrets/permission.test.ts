/**
 * Who in the page may read a value made with a secret. The engine refuses every request that
 * doesn't name the secrets as shown, so a reader is covered until it's given their ids; the files
 * here are given them. A new one fails until it has its line, with what keeps it to what the user
 * asked to see.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(process.cwd(), 'src-app/features/tools/bitsmixer');

const VIEW = 'inside a view that covers its value until Show';

const HOLDERS: Record<string, string> = {
  'engine/runtime.ts': 'a Check’s pass or fail',
  'features/check/use-failures-count.ts': 'how many of a Check’s rows failed',
  'features/nodes/result-strip.tsx': 'names the secrets, asks for nothing',
  'features/request/request-wires.ts':
    'the cookies wired in, at the press of Send: they go on in an output that is covered',
  'features/request/send.ts':
    'names the secrets to the host at the press of Send, asks for nothing',
  'features/request/trial-host.ts': 'the trial’s own: reads what a Send takes, answers with names',
  'features/save/save-list.ts': 'after the question a Save asks',
  'features/save/save-monitor.ts': 'after the question a Save asks',
  'features/secrets/covers.ts': 'where the ids come from',
  'features/secrets/view-cover.tsx': 'the cover itself',
  'features/secrets/view-shows.ts': 'what a view that shows its value gives its readers',
  'features/diff/diff-monitor-node.tsx': VIEW,
  'features/entropy/use-entropy-data.ts': VIEW,
  'features/hex/use-hex-windows.ts': VIEW,
  'features/image/use-image-data.ts': VIEW,
  'features/image/use-image-facts.ts': VIEW,
  'features/lists/list-stepper.tsx': VIEW,
  'features/lists/list-tree.tsx': VIEW,
  'features/lists/use-list.ts': VIEW,
  'features/nodes/monitor-copy-button.tsx': VIEW,
  'features/nodes/record-facts.ts': VIEW,
  'features/nodes/record-json.ts': VIEW,
  'features/nodes/tree-monitor-node/tree-monitor-view.tsx': VIEW,
  'features/nodes/use-wired-source.ts': VIEW,
  'features/text/use-auto-encoding.ts': VIEW,
  'features/text/use-line-index.ts': VIEW,
  'features/tree/copy.ts': VIEW,
  'features/tree/pins-section/pin-row.tsx': VIEW,
  'features/tree/use-path-check.ts': VIEW,
  'features/tree/use-record.ts': VIEW,
};

const GIVES = /\b(coversOf|coversOfNode|coversInto|useCoversInto|useViewClient|useViewShows)\b/;

test('only these files can name a secret as shown', () => {
  const files = readdirSync(ROOT, { recursive: true, encoding: 'utf8' })
    .map(file => file.replace(/\\/g, '/'))
    .filter(file => /\.tsx?$/.test(file) && !/\.test\./.test(file));
  const holders = files.filter(file => GIVES.test(readFileSync(join(ROOT, file), 'utf8')));
  expect(holders.sort()).toEqual(Object.keys(HOLDERS).sort());
});
