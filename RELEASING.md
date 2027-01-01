# Preparing a release

Starting with **0.0.2**, use npm’s `latest` tag so `opencode plugin add opencode-stargate` installs the plugin. Stargate remains an early preview. Existing `@next` users can [switch channels](documentation/installation.md#switch-from-next).

Pushes, pull requests and merges run checks only. Staging requires a separate decision after the release PR is merged. The [manual workflow](.github/workflows/stage.yml) can request approval from `master`. An npm maintainer approves the release separately.

## Rehearse locally

Use a fresh Linux checkout of the intended commit. Use Node 26 with npm 11.15 or later for staging. See [Contributing](CONTRIBUTING.md) for terminal prerequisites. Update the manifest, lockfile, [changelog](CHANGELOG.md), README and [installation examples](documentation/installation.md) together. Check the screenshots and demo against the packaged plugin.

```sh
npm ci --ignore-scripts --no-audit
npm audit --audit-level=high
npm run package:preview
npm run bench:feedback
npm run test:large
file="opencode-stargate-$(node -p 'require("./package.json").version').tgz"
(cd artifacts && sha256sum --check "$file.sha256")
tar -tzf "artifacts/$file"
npm stage publish "./artifacts/$file" --dry-run --offline --ignore-scripts --registry=http://127.0.0.1:1/ --access public --tag latest
```

The last command is an offline rehearsal. npm can print “staged” even in dry-run mode. No account or registry access is needed for that step. The release archive is built from the compiled files and public metadata. Running `npm pack` directly in the checkout retains the private development manifest. Use only the exact archive built for this commit, even if an older file has the same version and a matching checksum of its own.

Both [CI jobs](.github/workflows/ci.yml) run the terminal tests against their freshly packed archive, including a disposable registry install with no optional programs on PATH. Confirm both passed on the intended SHA. Verify release digests against upstream when updating OpenCode binaries. Compare repeated benchmarks on the same hardware with the [engineering targets](documentation/design/engineering.md#performance-acceptance).

## Stage after approval

1. Check `npm view opencode-stargate dist-tags versions --json`. Confirm the version is unused and record the current tags. The first preview used `next`. Leave that tag alone when staging for `latest`.
2. Set up the GitHub `npm-stage` environment restricted to `master` and configure [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `ingolfured/opencode-stargate`, workflow `stage.yml`, environment `npm-stage`. Grant stage-only access. Keep direct publishing and tag management disabled.
3. In Actions, run **Stage a release for npm approval** on the reviewed `master` commit. Enter the numeric version without a leading `v`. Both host versions and the performance checks must pass. The staging job verifies the tested Node 26.x archive and uses OIDC without a checkout or npm secret.
4. Confirm the workflow SHA, archive checksum, stage ID and intended `latest` tag. Review the files on npm. Reject an incorrect candidate. Only approve with 2FA when ready to make the release public.

If trusted publishing is unavailable, a maintainer can [stage manually](https://docs.npmjs.com/staged-publishing/) **instead of** running the workflow. Sign in with `npm login` and check `npm whoami`. Verify the exact archive from the merged commit and confirm there is no pending candidate for this version before running `npm stage publish "./artifacts/$file" --access public --tag latest --ignore-scripts`. The same review and approval apply.

## Verify after publication

Check `npm view opencode-stargate@latest version` against the approved version. Follow the [installation guide](documentation/installation.md) in a clean profile. Test **Alt+E** and **Alt+R**, remove the plugin and confirm the rest of the configuration is intact. Test switching from `@next` separately. Record the commit, supported hosts and checksum in the release notes.

## Manual checks still required

- Test with the user's real terminal, fonts, light and dark themes, hardware clipboard and any terminal multiplexer. Check tabs, wide characters, selection and wrapped lines.
- Check two sessions sharing one directory, an agent writing during a read, the user's real model configuration and one intentional message. Automated delivery uses a simulated receiver and a scripted loopback model.
- Check a configured, trusted Git remote with the intended authentication method. Automated Git fetches use only local test repositories.
- Check supported platforms individually. Linux results do not establish native Windows, WSL or macOS compatibility.

## Contents and rollback

The staging script copies compiled JavaScript, the README, the licence and an allowlist of metadata. It excludes local configuration, scripts, dependencies, design drafts, tests and logs. It checks relative imports, rejects unrecognised runtime imports and enforces a 140 KiB compressed limit. The checksum helps detect a changed archive. Distribute it through a trusted channel.

For an npm rollback, remove the current entry and pin the last working version, for example `opencode plugin add opencode-stargate@0.0.1`. For a local rollback, point the CLI plugin entry back to an earlier working directory and start a new TUI. To disable Stargate remove only its plugin entry. Keep the prior directory and any active Vim buffer intact until the switch is complete.
