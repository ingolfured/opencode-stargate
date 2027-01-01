# Preparing a preview

The first candidate is **0.0.1** on the `next` channel. The checkout stays private on npm. Pushes, pull requests and merges run checks only. The [staging workflow](.github/workflows/stage.yml) requires an explicit manual run on `master`. Only an npm maintainer can approve a staged preview for installation.

## Rehearse locally

Use a fresh Linux checkout of the intended commit. Use Node 26 with npm 11.15 or later for staging. See [Contributing](CONTRIBUTING.md) for terminal prerequisites. Keep the version in the manifest, lockfile, README and [installation examples](documentation/installation.md) consistent. Recheck the public package name before the first release.

```sh
npm ci --ignore-scripts --no-audit
npm audit --audit-level=high
npm run package:preview
npm run bench:feedback
npm run test:large
file="opencode-stargate-$(node -p 'require("./package.json").version').tgz"
(cd artifacts && sha256sum --check "$file.sha256")
tar -tzf "artifacts/$file"
npm stage publish "./artifacts/$file" --dry-run --offline --ignore-scripts --registry=http://127.0.0.1:1/ --access public --tag next
```

The last command is an offline rehearsal. npm can print “staged” even in dry-run mode. No account or registry access is needed for that step. The release archive is built from the compiled files and public metadata. Running `npm pack` directly in the checkout retains the private development manifest. Use only the exact archive built for this commit, even if an older file has the same version and a matching checksum of its own.

Both [CI jobs](.github/workflows/ci.yml) run the terminal tests against their freshly packed archive, including a disposable registry install with no optional programs on PATH. Confirm both passed on the intended SHA. Verify release digests against upstream when updating OpenCode binaries. Compare repeated benchmarks on the same hardware with the [engineering targets](documentation/design/engineering.md#performance-acceptance).

## First release and npm sign-in

**Stop until the owner authorizes public release preparation.** [Staging a new package](https://docs.npmjs.com/staged-publishing/) immediately creates a public `0.0.0-stage` placeholder. The candidate contents remain private until approval.

1. Sign in with `npm login` using the intended owner account, check `npm whoami` and enable two-factor authentication. Never paste credentials into chat, workflow files or the repository.
2. If the package does not yet exist, use the freshly verified archive from the rehearsal to bootstrap it. Only after authorization, run `npm stage publish "./artifacts/$file" --access public --tag next --ignore-scripts` against the public npm registry. Record the stage ID, SHA and digest. This is the first candidate. Do not also dispatch the workflow for the same version.
3. Review the staged files and tag on npm. Approve with 2FA only when ready to go live. Reject an incorrect candidate.
4. For later releases, configure the GitHub `npm-stage` environment for `master` and set up [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `ingolfured/opencode-stargate`, workflow `stage.yml`, environment `npm-stage`. Grant stage-only access. Leave direct publishing and dist-tag management disabled. Configure this near the next release since an unused registration expires after two days.

## Subsequent previews

Bump the version and merge the reviewed changes. From Actions, select **Stage a preview for npm approval**, select `master`, and enter the exact numeric version without a leading `v`. The workflow runs both host versions and the performance checks. A separate job receives the tested Node 26.x archive, verifies its checksum and uses OIDC to stage it under `next`. That job has no source checkout or npm secret. Review and approve the candidate separately on npm.

After approval, check `npm view opencode-stargate@next version` and follow the [fresh installation instructions](documentation/installation.md) in a clean profile. Test Explorer and Review, remove the plugin and confirm the rest of the configuration is intact. Record the commit, supported hosts and checksum in release notes. A GitHub release or promotion to `latest` is a separate decision.

## Manual checks still required

- Test with the user's real terminal, fonts, light and dark themes, hardware clipboard and any terminal multiplexer. Check tabs, wide characters, selection and wrapped lines.
- Check two sessions sharing one directory, an agent writing during a read, the user's real model configuration and one intentional message. Automated delivery uses a simulated receiver and a scripted loopback model.
- Check a configured, trusted Git remote with the intended authentication method. Automated Git fetches use only local test repositories.
- Check supported platforms individually. Linux results do not establish native Windows, WSL or macOS compatibility.

## Contents and rollback

The staging script copies compiled JavaScript, the README, the licence and an allowlist of metadata. It excludes local configuration, scripts, dependencies, design drafts, tests and logs. It checks relative imports, rejects unrecognised runtime imports and enforces a 140 KiB compressed limit. The checksum helps detect a changed archive. Distribute it through a trusted channel.

For a local rollback, point the CLI plugin entry back to an earlier working directory and start a new TUI. To disable Stargate remove only its plugin entry. Keep the prior directory and any active Vim buffer intact until the switch is complete.
