# Install Stargate

Stargate is a terminal plugin for local OpenCode sessions. Version 0.0.1 targets Linux. Until the first npm preview is available, use a checkout. Pick one installation method to avoid duplicate plugin entries.

## From npm

Once the preview is available, use the [OpenCode plugin manager](https://opencode.ai/docs/plugins/#manage).

```sh
opencode plugin add opencode-stargate@next
```

The command updates your global `cli.json`. Open a new terminal session with `opencode` in your project. At an empty prompt, press `Alt+E` or type `/sge`. You can browse from Home before starting a conversation. Use `?` for help.

The `next` tag follows early releases when you request an update. Check and install an update with these commands.

```sh
opencode plugin check opencode-stargate@next
opencode plugin update opencode-stargate@next
```

To remove the entry, run `opencode plugin remove opencode-stargate@next`. To pin the first release after it goes live, remove the tag entry and run `opencode plugin add opencode-stargate@0.0.1`. Use the same package specifier when removing a pin. Removing the plugin leaves [private review data](feedback.md#verify-a-fix) on disk.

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

- If `plugin add` reports a missing package, check that the preview has been published and the npm registry is reachable. A checkout works before publication.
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
