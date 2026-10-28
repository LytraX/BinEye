# CI checks

Every pull request into `master` runs the **Checks** workflow (`.github/workflows/checks.yml`) on
GitHub Actions. It can also be started by hand from the Actions tab (**Checks → Run workflow**).
There is no run on the push to `master` after a merge: the PR run already tested the merge of the PR
into `master`, and a second run would only cost Actions minutes.

**Cost:** a run takes about 1 minute 15 seconds (the first one, on PR #6: `npm ci` 24 s, `npm run
check` 42 s) on GitHub's 2-core Linux runner (the cheapest, 1× rate). Billing rounds each job up to
whole minutes, so a run bills 2 minutes: about 80 minutes a month at 40 PR pushes, well within the
Free plan's 2,000 included minutes for private repositories. Superseded runs are cancelled, which
saves the rest of their time.

**On GitHub Free** rulesets and branch protection aren't enforced on private repositories, so the
check can't block a merge: merge a PR only when `checks` is green.

## What runs

One job, `checks`, on `ubuntu-latest`:

1. Check out the commit (for a pull request: the merge of the PR into `master`).
2. Set up Node 24 (the `engines` version), with the npm download cache.
3. `npm ci`: a clean install exactly as `package-lock.json` says. It fails if `package.json` and
   the lock file disagree.
4. `npm run check`, which runs in order, stopping at the first failure:
   - `npm run typecheck`: `tsc --noEmit -p tsconfig.json`
   - `npm run lint`: `eslint ./src-app ./src-shared` (warnings don't fail the job, errors do)
   - `npm run test`: `jest`

A new push to the same branch or PR cancels the run still going for the older commit. The job is
stopped after 15 minutes. The workflow only reads the repository; it gets no secrets.

Builds and deploys are separate, manual workflows (`deploy_production.yml`,
`deploy_web_production.yml`) and don't run here.

## Running the same check locally

```sh
npm ci           # optional: only when you want a clean install like CI's
npm run check
```

Each step can also be run on its own (`npm run typecheck`, `npm run lint`, `npm test`).

CI runs on Linux, where file names are case-sensitive. An import whose case differs from the file
name (`./Block` for `block.tsx`) works on Windows and macOS but fails in CI; so does a test that
builds paths with `\`. Use the exact file name and `path.join` / `/`.

## Reading a failure

Open the failed run (the red cross next to the commit or on the PR, then **Details**) and expand the
red step. The step name tells you which part failed:

- **Install packages**: `npm ci` failed. Usually the lock file is out of date: run `npm install`
  locally and commit the updated `package-lock.json`.
- **Type-check, lint and test**: look at the last command echoed before the error
  (`> tsc ...`, `> eslint ...` or `> jest`). TypeScript and ESLint print `file:line` for each
  problem; Jest prints the failing test names under `FAIL` and a summary at the end.

A run that shows **cancelled** was replaced by a newer push and can be ignored. One that stopped at
the 15-minute limit usually means a test hangs.
