# Install Stargate

Stargate 0.0.2 is an early preview for local OpenCode sessions on Linux. We test with OpenCode 2.6.7 and 2.7.0. Use one installation method at a time.

## From npm

Use the [OpenCode plugin manager](https://opencode.ai/docs/plugins/#manage) to install the default release across your projects.

```sh
opencode plugin add opencode-stargate
```

OpenCode adds the plugin to your global `cli.json`. Start `opencode` in a project directory. At the empty prompt, press **Alt+E** to browse files or **Alt+R** to review changes. Press **?** for shortcuts or **Esc** to return to OpenCode.

To check for updates or install the newest default release, use the corresponding command and restart OpenCode after updating.

```sh
opencode plugin check opencode-stargate
opencode plugin update opencode-stargate
```

To uninstall, run `opencode plugin remove opencode-stargate`. OpenCode keeps your other settings and [private review data](feedback.md#verify-a-fix).

## Switch from next

If [npm](https://www.npmjs.com/package/opencode-stargate?activeTab=versions) still lists `0.0.0-stage` as `latest`, keep your existing preview or install `opencode-stargate@0.0.1`. That version has read-only GitHub access.

Once `latest` is 0.0.2 or newer, replace your `@next` entry. The preview channel can stay on an older version.

```sh
opencode plugin remove opencode-stargate@next
opencode plugin add opencode-stargate
```

If you pinned a version, use that exact name in the removal command instead. To pin 0.0.2 after release, run `opencode plugin add opencode-stargate@0.0.2`. Restart OpenCode after switching.

## Optional tools

Install the tools for the features you use. The packaged plugin loads without a development toolchain.

| Feature                         | Programs on PATH                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Local and GitHub review         | Git. For private repos, [sign in via Alt+R → Ctrl+K](github.md#sign-in-from-opencode) or set a token. |
| Filename and text search        | ripgrep (`rg`)                                                                                        |
| Editing                         | `vim`                                                                                                 |
| Clipboard                       | `wl-copy` and `wl-paste` on Wayland or `xclip` on X11                                                 |
| Images and SVG                  | ImageMagick (`magick` or `convert`) and `rsvg-convert`                                                |
| PDF pages and page count        | Poppler (`pdftocairo` and `pdfinfo`)                                                                  |
| Open externally, move and trash | `xdg-open`, GNU `mv` and `gio` with a working Wastebasket                                             |

## Troubleshooting

- If OpenCode reports `Plugin package has no server, GUI, or TUI entrypoint`, check for the [npm placeholder](#switch-from-next). Once 0.0.2 is available, remove the old entry and install again.
- If `plugin add` cannot find the package, check that OpenCode can reach the npm registry and that the requested version is available.
- If `plugin check` or `plugin update` reports that the OpenCode service port is in use, add `--standalone` to that command to use a temporary server.
- If the shortcut has no effect, start a fresh local OpenCode window, clear the native prompt and try `/sge`. A nonempty native prompt keeps its existing Alt+E binding. Check for an old local path in `cli.json`.
- If search or editing reports a missing program, install the tool and restart OpenCode from a shell where `command -v rg` or `command -v vim` succeeds. You can still press Tab to read files.
- If Review cannot find a base, open a Git worktree and press `B` to choose a branch. Opening Explorer or local Review can fetch the configured Git remote.
- When switching installation methods, save any open Vim buffer and remove the old plugin entry first. Keep the rest of your config intact.

## From an archive

Place the supplied `.tgz` and `.sha256` files together. Check the digest, then extract into an empty directory. OpenCode provides the runtime. No development dependencies are needed.

```sh
sha256sum --check opencode-stargate-0.0.2.tgz.sha256
mkdir opencode-stargate
tar -xzf opencode-stargate-0.0.2.tgz -C opencode-stargate --strip-components=1
```

## From a checkout

Use Node 26.4 or newer and npm for development. Rebuild after editing the source.

```sh
git clone https://github.com/ingolfured/opencode-stargate.git
cd opencode-stargate
npm ci --ignore-scripts
npm run build
pwd
```

Use the printed directory in the configuration below.

## Enable a local build

In the OpenCode CLI config (on Linux, usually `~/.config/opencode/cli.json`), add an entry to the existing `plugins` array using the absolute path to this project. Keep the directory in place while registered. To disable it, remove just that entry and restart the TUI.

```json
{
  "plugins": [{ "package": "/absolute/path/to/opencode-stargate" }]
}
```

Restart the TUI after changing the configuration. Use `"options": { "embeddedVim": false }` beside `package` to prefer the same-terminal external editor. The global commands are `stargate.explore`, `stargate.review` and `stargate.github`. Running a new shell or service on a remote machine is outside this preview.
