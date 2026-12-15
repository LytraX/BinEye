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
5. `node scripts/bitsmixer/check-version-bump.mjs`: the versions of BitsMixer's ops, format
   descriptions and built-in chains, against the last release's tag (ENGINE.md, "Versions").

A new push to the same branch or PR cancels the run still going for the older commit. The job is
stopped after 15 minutes. The workflow only reads the repository; it gets no secrets.

Builds and deploys are separate workflows (`build.yml`, `deploy.yml`; see the README's Release
section) and don't run here.

## Float full

`npm test` checks a seeded stride of the float core's samples (every 29th case of
`src-app/utils/float/arith-samples.test.ts`), which keeps it fast. The **Float full** workflow
(`.github/workflows/float-full.yml`) runs every case: `npm run test:float-full`, the float tests with
`FLOAT_SAMPLES=full` (every E4M3 and E5M2 pair, 100,000 binary16 and bfloat16 pairs, 20,000 cases
per operation; see [Float Operation Nodes](../architecture/sheets/calculator/nodes/FLOAT_OPERATION.md),
"The test plan").

- **When:** pull requests into `master` or a `release/**` branch that change
  `src-app/utils/float/**`, and by hand (**Float full → Run workflow**, or
  `gh workflow run float-full.yml --ref <branch> -f runners=self`).
- **Where:** with the runners choice `self` (the `runners` input, else the `RUNNERS` variable;
  never for a pull request from a fork), on the self-hosted `bineye-linux` runner
  ([Self-hosted runners](self-hosted-runners.md)). Otherwise a public repository runs it on
  GitHub's runner, and a private one skips the job, so it costs no Actions minutes there.
- **Time:** about 2.5 minutes of jest after `npm ci`; the job stops after 15 minutes.

Locally: `npm run test:float-full` (it sets the variable itself, so it works the same in cmd,
PowerShell and sh; extra arguments go to jest, as in `npm run test:float-full -- --verbose`).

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
