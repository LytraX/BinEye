# Updates

How a copy of BinEye learns of a newer version. It tells, and links the download; it never
downloads or installs anything. The app's side is `src-app/features/updates/` and
`src-app/features/start-questions/`, the host's `InstallKind`, `UpdateCheck` and `UpdateRequest` in
`src-bin/infrastructure/`.

## Who checks

Only a copy with no updater of its own:

| Copy | `backend.installKind` | Checks |
| --- | --- | --- |
| Windows installer: the exe is in `bin`, beside the folder's `Uninstall.exe` | `windows-installer` | yes |
| Windows, any other place | `windows-portable` | yes |
| macOS app | `macos` | yes |
| AppImage: `$APPIMAGE` is set, and the program is inside `$APPDIR` | `appimage` | yes |
| Microsoft Store: the process has a package identity | `microsoft-store` | no |
| Snap: the program is inside `$SNAP` | `snap` | no |
| Flatpak: `/.flatpak-info` is there, and the program is inside `/app` | `flatpak` | no |
| Any other Linux program | `null` | no |
| Web, PWA, VS Code | no host | no |

An environment variable alone decides nothing: a program started from a snap or an AppImage inherits
its variables, so the program's own path has to be inside. A Flatpak is told by the file that Flatpak puts
into each sandbox, and by the program's own path too: another app's terminal may be in one.

The host registers `checkForUpdate` only in a copy that checks. The page reads that: with no binding,
`updates` (`updates.ts`) is null, and there's no question, notice, setting, stored key or request.
Settings then says in one line who updates BinEye. A dev server's page in a browser has no host, so
no check.

## The request

`checkForUpdate()` takes no arguments and asks one address, written in the host:
`https://bineye.lytrax.io/downloads/latest.json`, which `deploy.yml` writes with each release. A
**debug** build takes another address from `BINEYE_UPDATE_URL`, for tests; a release build has no
code for it.

- **The system's HTTP stack:** WinHTTP, NSURLSession, libsoup 3 (which WebKitGTK already brings).
  The system's proxy applies. HTTPS only, the certificate checked.
- **One GET.** `User-Agent: BinEye/<version>`, `Accept: application/json`, and what HTTP needs. No
  cookies kept or sent, nothing cached, no `Accept-Language` (macOS can't leave the header out: it
  goes empty). When the server drops the connection without an answer, macOS sends it again by
  itself, up to three times in all.
- **No redirect is followed:** a 302 is an answer with the status 302.
- **Limits:** 15 seconds for all of it, 64 KiB of answer.
- **Off the UI thread,** on one worker. Askers meanwhile get the same answer. A quit cancels it.
- **Read:** the answer must be a JSON object whose `version` is exactly `x.y.z`. Nothing else in it is
  read, and no address from it is ever opened: the download links are the app's own.

The result is `{ success: true, version }`, or `{ success: false, error, status? }`:

| `error` | Meaning |
| --- | --- |
| `offline` | no server got the request: no network, no such host, a connection or certificate refused |
| `timeout` | the request went out, and no whole answer came in time |
| `http` | an answer with another status than 200, in `status` |
| `invalid` | an answer that isn't what it should be, or a connection that broke off |

The line between `offline` and the rest is whether the request went out, since it decides when the
next check is.

## When a check runs

`update-checker.ts`, with the clock, the request and the storage given to it.

- **Only with a yes** in the setting. The first look is 5 seconds after the start, then every 10
  minutes, and at once when the choice becomes yes.
- **Due** 24 hours after the last check, and an hour after one that reached no server. Any answer is
  its day's check, a bad one too.
- **One for every window.** The windows of the app, and copies beside each other, share the storage
  file. A window takes in the file, writes the check's time and a random id, waits 250 ms, and reads
  the file again: it asks only if the id is still its own and the choice still yes. The time is
  written before the request, so a copy that quits meanwhile doesn't make the next one ask again.
  When no server was reached, the time before is put back.
- **The clock set back:** a last check in the future is set to now, so the next one is a day away,
  however far the clock went.
- **An automatic check that fails shows nothing.**
- ***Check now*** asks at once, whatever the choice and the time. It's the day's check too. Only its
  failure shows, in Settings.

The sidebar's own window is drawn by the page that opened it, so it has no check of its own.

### What is kept

In the [storage file](HOST.md#the-storage-file), through the [settings layer](SETTINGS.md), field by
field in [OTHER_PERSISTED_DATA.md](formats/OTHER_PERSISTED_DATA.md#the-update-check-app-settings-and-bineyeupdates):
`app-settings` has the choice, `bineye.updates` the times, the newest version and the skipped one.

## The question

A start with no answer stored asks, a new user and one who updated alike.
`features/start-questions/` has a list of questions (`questions.ts`): whether it's open here, its
texts and its answers. Another question is another entry, asked after this one.

- It's the app's dialog, with two equal answers and neither chosen beforehand. Escape, × and a press
  outside are no answer: it's asked at the next start.
- It waits until the start is drawn and nothing else is in the way: a dialog, another modal, or the
  message of a file that couldn't be opened. When another dialog takes its place, it waits for that
  one and comes back.
- Answered in Settings or in another window, it closes.

## The notice

While the newest version known is newer than this copy (semver: `4.3.0-rc.1` comes before `4.3.0`)
and than the skipped one, an icon shows in the sidebar over the settings' gear. Its popover has
*Download* (the `/downloads/<name>` redirect of this copy's kind and architecture,
`update-links.ts`), *What's new*
(`https://bineye.lytrax.io/help/whats-new`: the app's own page, from the `CHANGELOG.md` bundled with
each build, so the site's has the newest version) and *Skip this version*. Settings keeps saying a skipped
version is available.

## Tests

- `src-bin/infrastructure/tests/update_check_tests.cpp` (`update-check-tests`): the kinds, the
  address, the answer read. `update-check-tests <url>` makes one request and prints its result.
- `update-checker.test.ts`: the rules on a fake clock. `update-checker.model.test.ts`: seeded lives
  of several copies over one storage file.
- `start-questions.test.tsx`, `update-texts.test.ts`: the question, Settings' line, the links.
