# Release checklist

For developers: the whole order from "master is ready" to "every channel has 2.0.0", and the
hotfix variant. The per-workflow details and the one-time account setup (Marketplace Trusted
Publishing policy, Open VSX token) are in [Development](development.md) (**Release** section). This is a developer
doc: it is never uploaded to the site (`deploy.yml` uploads only `docs/en/app/`).

The conventions (Phase F decisions): one version for the app, the desktop builds, the web and the
extension (`npm run set-version`), one annotated tag `v<version>` for every channel, a
`release/<major.minor>` branch that lives for that version. Release candidates (`2.0.0-rc.1`,
`2.0.0-rc.2`, ...) are built from that branch and tested on `bineye-next` before the final version
is tagged: see [Release candidates](#release-candidates).

Worked with `2.0.0`; substitute the version.

## What a version number means

- **Major:** a significant step for BinEye, such as a rewrite or another technology. A change that
  breaks something isn't enough on its own.
- **Minor:** new features, and any change to what scripts and agents rely on.
- **Patch:** fixes only, never such a change.

Scripts and agents rely on `bineye-cli`'s commands, options, exit codes and output, and on the names
and answers of the MCP tools. Add to these rather than change them. A change that is worth it is
listed in the changelog under *Changes for scripts*, with what to do about it. Documents and BitsMixer's
ops don't depend on this: they have versions of their own.

## Before cutting

- [ ] `master` is ready: every PR merged, its Checks run green.
- [ ] `npm run check` is green locally.
- [ ] The guides' pictures show the app as it is released: `npm run docs:pictures`, look at each one
  that changed, then write them with `--write`
  ([A guide's picture](../architecture/DOCS.md#a-guides-picture)).
- [ ] The engine's macOS, sanitizer and fuzz jobs, which pull requests leave out, are green on what is
  released. macOS and the sanitizers: `gh workflow run bitsmixer-engine.yml --ref master`, and on the release
  branch when it has engine changes of its own. The fuzz job finds nothing to do in that run, since
  it compares with `master`: look at the last Sunday's run, which fuzzes every op, and at the nights
  since, which fuzz what changed.
- [ ] The listings and announcements are drafted, from the release's changelog: the Microsoft
  Store fields (What's new, description, short description, product features, 1920x1080
  screenshots with captions), the Snap Store page (edited on snapcraft.io: the page no longer
  reads `snapcraft.yaml`, keep its `description` the same), the extension's README and images
  (the README loads them from `downloads/<version>/vscode/images/`), the blog post and the Reddit
  comment.
- [ ] The app's own pages under `docs/en/app/` (the start screen's links, the
  privacy policy, and About and Support, which only the site has) and the start screen's own texts (`i18n/languages/en/start-screen.ts`): every link answers, and nothing names an old
  version, date or post. They ship inside every package (and the site serves the copy of the
  last deploy), so whatever the release carries stays until the next release. Point a link that
  goes stale at a stable address instead (the blog: `https://lytrax.io/go/bineye-blog`, step 18).

## Release candidates

Each candidate is a tagged build of the release branch, with a draft GitHub release and a deploy
to `bineye-next`. Make the branch as in step 1 below, then for each candidate:

```sh
npm run set-version -- 2.0.0-rc.1
npm run set-version -- --check
git commit -am "build: set the version to 2.0.0-rc.1"
git tag -a v2.0.0-rc.1 -m 2.0.0-rc.1
git push --atomic origin release/2.0 v2.0.0-rc.1      # starts build.yml
gh workflow run github-release.yml -f run-id=<run of tag v2.0.0-rc.1>
gh workflow run deploy.yml -f target=next -f run-id=<run of tag v2.0.0-rc.1>
```

- Test it as in steps 7 and 8. Fixes go as PRs into `release/2.0`; the next candidate carries them.
- A candidate gets no heading in the changelogs: its changes are listed under `Unreleased`.
- Its draft release is seen only by people with write access to the repository. Its run's
  artifacts are listed on the run's public page and kept for 7 days.
- The production deploy and the Marketplace, Open VSX and Snap Store workflows refuse a candidate,
  dry runs included: their dry runs are made on the final version's run.
- When the last candidate passes, go on with step 2 below and `npm run set-version -- 2.0.0`.

## Cut the release

1. [ ] Branch off `master` and set the version:

   ```sh
   git checkout -b release/2.0 master
   git push -u origin release/2.0
   npm run set-version -- 2.0.0 --dry-run
   npm run set-version -- 2.0.0
   ```

2. [ ] Changelogs (user-facing wording only, no AI attribution - repo rule):
   - `CHANGELOG.md`: date the heading: `## 2.0.0 - 2026-MM-DD`.
   - `src-vscode/CHANGELOG.md`: heading `## 2.0.0` (the Marketplace shows it).
   - The dated heading is what puts the version on the app's What's new page (`/help/whats-new`),
     which the notice of a new version links. Nothing else to do for it.
3. [ ] Version references in the user docs: grep `docs/en/setup/*-install.md` for the old version
   (the file names in the checksum examples) and bump them. The links need nothing: they use the
   stable `/downloads/<name>` redirects (`SHA256SUMS` and `vsix` too), which `deploy.yml` points at
   the new version. The install notes are in-app pages (`/help/...`): they ship inside the app and
   need no extra step, nothing uploaded on their own.
4. [ ] Commit "Release 2.0.0" as a PR into `release/2.0` (Checks run on `release/**`); merge.
5. [ ] Tag from the branch and push - the tag's push starts `build.yml` with every platform:

   ```sh
   git checkout release/2.0 && git pull
   git tag -a v2.0.0 -m 2.0.0
   git push origin v2.0.0
   ```

## Build and test

6. [ ] Watch the build (25 to 35 min on GitHub's runners; cancel it if it hangs):

   ```sh
   gh run list --workflow build.yml --limit 3
   gh run watch <run id>
   ```

   All eleven artifacts must exist: `BinEye-2.0.0-{web,windows,windows-arm64,macos,linux,snap}`,
   `bineye-2.0.0-vsix`, `bineye-cli-2.0.0-{windows,windows-arm64,macos,linux}`. The run has others,
   which its jobs take from each other
   ([Development](development.md#release-builds-on-github-buildyml)).
   The tag's run uses the self-hosted runners when the repository variable `RUNNERS` is `self`
   (the machines must be on, or its jobs wait in the queue): see [Self-hosted runners](self-hosted-runners.md).
7. [ ] Test the artifacts on these machines: a Windows x64 PC (the portable exe); a clean Windows 10
   machine without the VC++ runtime (the installer, the portable exe and the MSIX, signed with
   `scripts/sign-msix.ps1` for sideloading); a Windows 11 ARM64 machine (the arm64 portable,
   installer and MSIX natively, the x64 installer emulated); a Mac with Apple Silicon (the arm64 zip
   natively, the x64 zip under Rosetta); an Ubuntu 24.04 machine (the AppImage, and the snap,
   installed straight from the artifact with `sudo snap install --dangerous
   bineye_2.0.0_amd64.snap`). Each one opens the 1.5.4 fixture document:

   ```sh
   gh run download <run id> --dir <folder>
   npm run smoke:vscode -- --vsix <folder>/bineye-2.0.0.vsix    # the extension: 19 checks
   ```

   In VS Code, install the `.vsix`, open a `.bitsmixer.bineye` document (one of BitsMixer's examples,
   saved from the app) and see its results: the smoke test doesn't run BitsMixer.

   On the same machines, `bineye-cli` from its artifact, unpacked: `--version` and `run` of a
   document. The build runs neither the Windows ARM64 program nor, on a Mac without Rosetta, the
   macOS x64 one.

8. [ ] Deploy the run to `next` and test the web there - the app, a download, `SHA256SUMS`, the
   `/downloads/` redirects (on `next` they point at `next`), and the in-app help pages: the
   welcome screen's install-notes links and a deep link such as
   `https://bineye-next.lytrax.io/help/windows-install`. Open a BitsMixer example in the browser and
   see its results, then once more without a network:

   ```sh
   gh workflow run deploy.yml -f target=next -f run-id=<run id>
   ```

9. [ ] Fixes go as PRs into `release/2.0`, then build the branch and deploy it to `next` again:

   ```sh
   gh workflow run build.yml --ref release/2.0        # add -f macos=true -f snap=true to include them
   ```

10. [ ] Merge `release/2.0` back into `master` (PR, with a merge commit, never squashed), as soon as
    the tag's build passed its tests and before any deploy. Until then `master` doesn't descend from
    the new tag, so the version check of its pull requests compares BitsMixer's ops with the release
    before, and passes versions that are already released. An op, a format description or a chain that
    changed on `master` after the branch was cut has to be raised now, and the check says which. Raise
    it on a branch of its own, never on `release/2.0`, whose code is the tag's: make the branch from
    `release/2.0`, merge `master` into it, raise there, and open the pull request from it. A fix that
    comes after the merge goes back the same way.

## Release

11. [ ] **The GitHub release**, before the production deploy: the site's download links lead to its
    files. Make its draft from the **tag's** run, open it and look at its fifteen files, then publish it
    with its notes (a short summary with a link to `CHANGELOG.md`):

    ```sh
    gh workflow run github-release.yml -f run-id=<run of tag v2.0.0>
    gh release edit v2.0.0 --notes-file <notes.md> --draft=false
    ```

    One of the files is the source of the AppImage's runtime and libfuse, whose license asks for it in
    the same place: never publish the release without it.
12. [ ] Deploy the **tag's** run to production (it refuses anything else):

    ```sh
    gh workflow run deploy.yml -f target=production -f run-id=<run of tag v2.0.0>
    ```

    It refuses until the GitHub release is published with the run's own files. Its `Check the site`
    step must end green.
13. [ ] **The first 2.x deploy only**: purge `https://bineye.lytrax.io/sw.js` in Cloudflare. The
    1.5.x site served it `immutable` and Cloudflare keeps that copy; until it is purged, 1.5.x
    browsers keep the old service worker.
14. [ ] Smoke the live site: the app opens, every download matches `SHA256SUMS`, the twelve stable
    Windows/macOS/Linux links (`win64-installer`, `win64-portable`, `win-arm64-installer`,
    `win-arm64-portable`, `macos-arm64`, `macos-x64`, `linux-x64-appimage`, and `bineye-cli`'s
    `cli-win64`, `cli-win-arm64`, `cli-macos-arm64`, `cli-macos-x64`, `cli-linux-x64`) redirect to 2.0.0,
    `latest.json` says 2.0.0, the files under `/docs/en/app/` are the new ones, and
    `/help/whats-new` starts with 2.0.0. From here on, copies of BinEye that check for
    updates tell their users.
15. [ ] **Microsoft Store** (manual, decision Q11):
    - Get the two MSIX from the run's artifacts (`gh run download <run id> --name <artifact>
      --dir <folder>`): `BinEye-2.0.0-win64.msix` from `BinEye-2.0.0-windows` and
      `BinEye-2.0.0-win-arm64.msix` from `BinEye-2.0.0-windows-arm64`.
    - Partner Center → BinEye → **Packages** → add **both** packages to the same submission: the
      Store gives every device the package of its architecture (arm64 PCs get the arm64 one,
      x64 PCs the x64 one; devices on the published neutral 2.0.0 package update to their
      architecture's package, since its version is higher).
    - Remove any older package whose architecture differs from both (2.0.0 was Neutral): Partner
      Center replaces a package by itself only for the same architecture.
    - Release notes: the version's entry of `CHANGELOG.md`; check the listing text and screenshots.
    - Submit and wait for certification (~1-3 days); then confirm the listing shows 2.0.0 and the
      app updates.
    - The MSIX in the artifacts are unsigned on purpose - the Store signs them. They are never
      offered as a download.
16. [ ] **VS Code extension**, the dry run too, only after the production deploy (step 12). The
    dry run asks the live site for the README's pictures (`downloads/<version>/vscode/images/`), and
    a 404 it gets there stays in Cloudflare's cache for minutes after the deploy. First time only: create the Marketplace **Trusted Publishing
    policy** (fields: [Development](development.md) → *Publishing the extension*), for `LytraX/BinEye`:
    one made for an earlier repository doesn't match. In a private repository the policy must be
    used **within 48 hours** of its creation, so there create it just before this step:

    ```sh
    gh workflow run publish-extension.yml -f run-id=<run of tag v2.0.0>                    # dry run: all checks
    gh workflow run publish-extension.yml -f run-id=<run of tag v2.0.0> -f dry-run=false   # publish
    ```

    Open VSX publishes in the same run, with its trusted publisher or the `OVSX_PAT` secret
    ([Development](development.md) → Open VSX checklist). Skip it with `-f openvsx=false`.
17. [ ] **Snap Store.** Dry run first (it checks the run, the tag and the snap's own metadata and
    prints the upload command); then publish. `publish-snap.yml` uploads the run's
    `BinEye-2.0.0-snap` file, unchanged, to the `stable` channel. First time only: the `bineye`
    name must be registered in the Store and the store account's login stored in the
    `SNAPCRAFT_STORE_CREDENTIALS` secret ([Development](development.md) → *Publishing the snap*):

    ```sh
    gh workflow run publish-snap.yml -f run-id=<run of tag v2.0.0>                    # dry run: all checks
    gh workflow run publish-snap.yml -f run-id=<run of tag v2.0.0> -f dry-run=false   # publish
    ```

    The Store can hold the first release of a new name for review. Afterwards:
    `https://snapcraft.io/bineye` shows 2.0.0 on `stable` and `sudo snap install bineye` gets it.
18. [ ] After the release: the blog post (lytrax.io) and the BinEye Reddit thread. `SHA256SUMS`,
    `latest.json` and the download redirects were written by `deploy.yml` - nothing manual there.
    Then point `https://lytrax.io/go/bineye-blog` (the welcome screen's "Blog post") at the new
    post: a Cloudflare redirect rule in the zone `lytrax.io`, **Rules → Redirect Rules** (the
    dynamic redirect rule whose source is `/go/bineye-blog`); edit its target URL, or with the
    API `cf rulesets rules edit` (the zone's `http_request_dynamic_redirect` ruleset lists the
    rule and its id). Check it: `curl -sI https://lytrax.io/go/bineye-blog` answers 302 with the
    new post as `Location`.

## Hotfix (2.0.1)

Same order, but only the channels that changed - a version number is never reused, a channel may
skip one (2.0.1 can be extension-only while the Store stays at 2.0.0; its certification takes
days):

1. [ ] Fix as a PR into `release/2.0`, with `npm run set-version -- 2.0.1` and a
   `## 2.0.1 - 2026-MM-DD` section in `CHANGELOG.md` and/or `src-vscode/CHANGELOG.md`
   (whichever the fix touches).
2. [ ] Tag `v2.0.1` from `release/2.0` and push; watch `build.yml`; test what changed.
3. [ ] Merge `release/2.0` back into `master` right then, as in step 10 above and for the same reason.
4. [ ] Publish the GitHub release (step 11 above), then
   `gh workflow run deploy.yml -f target=production -f run-id=<run of tag v2.0.1>` - it updates the
   redirects and `latest.json`. No Cloudflare purge (already done in 2.0).
5. [ ] The extension changed: run `publish-extension.yml`. The app changed: upload the new MSIX
   in Partner Center, and publish the new snap with `publish-snap.yml` (Linux users on `stable`
   get it with their next snapd refresh).
   If the earlier version's Store submission is still in certification, don't cancel it: Partner
   Center allows one submission at a time, and cancelling starts the wait over. Release the other
   channels, then submit the new version once the earlier one is published.
