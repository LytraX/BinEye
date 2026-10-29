// Publishes the extension to the VS Code Marketplace: `vsce publish` of the version in
// package.json as it is (no bump: the app and the extension share the version), then the tag
// ext-v<version>. `vscode:prepublish` builds the app and the extension first.
//
//   node scripts/publish.mjs --images-url <https://…/> --yes
//
// Nothing is published without --yes, or with uncommitted changes. The repository is private, so
// vsce can't point README.md's relative image links at it: --images-url is the public folder that
// holds a copy of `images/` (vsce's --baseImagesUrl).
import { execSync } from 'child_process';
import { readFileSync } from 'fs';

const args = process.argv.slice(2);
const imagesUrl = args[args.indexOf('--images-url') + 1];
const confirmed = args.includes('--yes');

try {
  if (!args.includes('--images-url') || !/^https:\/\//.test(imagesUrl ?? '')) {
    throw new Error('--images-url <https://…/> is required (the public copy of images/)');
  }
  if (execSync('git status --porcelain', { encoding: 'utf8' }).trim() !== '') {
    throw new Error('the working tree has uncommitted changes');
  }

  const { version } = JSON.parse(readFileSync('./package.json', 'utf8'));
  const command =
    `vsce publish --no-git-tag-version --no-update-package-json --allow-missing-repository ` +
    `--baseImagesUrl ${imagesUrl}`;

  if (!confirmed) {
    console.log(`Would publish ${version} with: ${command}`);
    console.log('Then tag ext-v' + version + '. Run again with --yes to do it.');
    process.exit(0);
  }

  console.log(`Publishing extension ${version}...`);
  execSync(command, { stdio: 'inherit' });
  execSync(`git tag ext-v${version}`, { stdio: 'inherit' });

  console.log(`\n✅ Published and tagged ext-v${version}`);
  console.log('Run: git push --tags');
} catch (error) {
  console.error('Error:', error instanceof Error ? error.message : error);
  process.exit(1);
}
