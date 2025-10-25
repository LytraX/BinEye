import { execSync } from 'child_process';
import { readFileSync } from 'fs';

const versionType = process.argv[2] || 'patch';

try {
  // Publish (vscode:prepublish runs automatically)
  console.log(`Publishing extension (${versionType})...`);
  execSync(
    `vsce publish ${versionType} --no-git-tag-version --allow-missing-repository -m "chore(ext): release %s"`,
    { stdio: 'inherit' }
  );

  // Get the new version (re-read after vsce updated it)
  const pkg = JSON.parse(readFileSync('./package.json', 'utf8'));
  const version = pkg.version;

  // Create custom tag
  execSync(`git tag ext-v${version}`, { stdio: 'inherit' });

  console.log(`\n✅ Published and tagged ext-v${version}`);
  console.log('Run: git push && git push --tags');
} catch (error) {
  console.error('Error:', error);
  process.exit(1);
}
