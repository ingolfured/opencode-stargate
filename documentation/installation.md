# Install Stargate

Stargate is a terminal plugin for local OpenCode sessions on Linux. We tested [version 0.0.1](https://www.npmjs.com/package/opencode-stargate/v/0.0.1) with OpenCode 2.6.7 and 2.7.0. Use one installation method at a time to avoid duplicate plugin entries.

## From npm

Install the preview with the [OpenCode plugin manager](https://opencode.ai/docs/plugins/#manage). Include `@next` to select the preview channel.

```sh
opencode plugin add opencode-stargate@next
```

OpenCode adds the plugin to your global `cli.json`. Start `opencode` in a project directory. At the empty prompt, press `Alt+E` or type `/sge`. You should see your project files on the left. Press `?` for shortcuts or `Esc` to return to OpenCode.

To check which version is installed, run the first command. Run the second to update to the newest preview.

```sh
opencode plugin check opencode-stargate@next
opencode plugin update opencode-stargate@next
```

To uninstall, run `opencode plugin remove opencode-stargate@next`. OpenCode keeps your other settings and [private review data](feedback.md#verify-a-fix).

To stay on 0.0.1, remove the `@next` entry if installed, then run `opencode plugin add opencode-stargate@0.0.1`. To remove that version, run `opencode plugin remove opencode-stargate@0.0.1`.

## Optional tools

Install the tools for the features you use. The packaged plugin loads without a development toolchain.

| Feature                         | Programs on PATH                                                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Local and GitHub review         | Git. Private GitHub access also needs an existing GitHub CLI login or token. See [GitHub review](github.md). |
| Filename and text search        | ripgrep (`rg`)                                                                                               |
| Editing                         | `vim`                                                                                                        |
| Clipboard                       | `wl-copy` and `wl-paste` on Wayland or `xclip` on X11                                                        |
| Images and SVG                  | ImageMagick (`magick` or `convert`) and `rsvg-convert`                                                       |
| PDF pages and page count        | Poppler (`pdftocairo` and `pdfinfo`)                                                                         |
| Open externally, move and trash | `xdg-open`, GNU `mv` and `gio` with a working Wastebasket                                                    |

## Troubleshooting

- If OpenCode says `Plugin package has no server, GUI, or TUI entrypoint`, run `opencode plugin add opencode-stargate@next`. Omitting `@next` can select npm's `0.0.0-stage` placeholder.
- If `plugin add` cannot find the package, check that OpenCode can reach the npm registry and your command includes `@next` or `@0.0.1`.
- If the shortcut has no effect, start a fresh local OpenCode window, clear the native prompt and try `/sge`. A nonempty native prompt keeps its existing Alt+E binding. Check for an old local path in `cli.json`.
- If search or editing reports a missing program, install the tool and restart OpenCode from a shell where `command -v rg` or `command -v vim` succeeds. You can still press Tab to read files.
- If Review cannot find a base, open a Git worktree and press `B` to choose a branch. Opening Explorer or local Review can fetch the configured Git remote.
- When switching installation methods, save any open Vim buffer and remove the old plugin entry first. Keep the rest of your config intact.

## From an archive

Place the supplied `.tgz` and `.sha256` files together. Check the digest, then extract into an empty directory. OpenCode provides the runtime. No development dependencies are needed.

```sh
sha256sum --check opencode-stargate-0.0.1.tgz.sha256
mkdir opencode-stargate
tar -xzf opencode-stargate-0.0.1.tgz -C opencode-stargate --strip-components=1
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
