# Preparing a preview

The source checkout has `private: true`. The workflow runs checks only. Publishing requires a separate decision by the maintainer.

1. Verify the intended version in `package.json` and the lockfile. Update archive names in the README, release notes and any installation examples together. Check the npm package name before a first publication.
2. Use a clean Linux checkout. Run `npm ci --ignore-scripts` and `npm audit --audit-level=high`. Confirm that the OpenCode host, its public type packages and the CI binary pin are compatible. When changing the binary, verify the release digest before changing the workflow.
3. Run `npm run package:preview`. It runs `verify`, then writes a tarball and a SHA-256 file to the ignored `artifacts/` directory. Check the digest inside that directory using `sha256sum --check *.sha256`. Inspect the contents with `tar -tzf`. Use this archive for distribution. A plain `npm pack` in the checkout retains the private development manifest.
4. Run `npm run bench:feedback` and `npm run test:large` before a performance-sensitive release. Compare repeated runs on the same hardware. Keep the [engineering targets](documentation/design/engineering.md#performance-acceptance) separate from the automated correctness check.
5. Check the archive in a clean local profile and perform the manual checks below. Record which operating systems and terminals were exercised. Confirm that the [hosted checks](.github/workflows/ci.yml) passed on the exact candidate commit.
6. If publication is approved later, use the verified archive for the GitHub release and a prerelease npm tag. Verify a fresh install by package name before recommending it. Retain the previous version for rollback. Never commit registry tokens.

## Manual checks still required

- Test with the user's real terminal, fonts, light and dark themes, hardware clipboard and any terminal multiplexer. Check tabs, wide characters, selection and wrapped lines.
- Check two sessions sharing one directory, an agent writing during a read, the user's real model configuration and one intentional message. Automated delivery uses a simulated receiver and a scripted loopback model.
- Check a configured, trusted Git remote with the intended authentication method. Automated Git fetches use only local test repositories.
- Check supported platforms individually. Linux results do not establish native Windows, WSL or macOS compatibility.

## Contents and rollback

The staging script copies compiled JavaScript, the README, the licence and an allowlist of metadata. It excludes local configuration, scripts, dependencies, design drafts, tests and logs. It checks relative imports, rejects unrecognised runtime imports and enforces a 100 KiB compressed limit. The checksum helps detect a changed archive. Distribute it through a trusted channel.

For a local rollback, point the CLI plugin entry back to an earlier working directory and start a new TUI. To disable Stargate remove only its plugin entry. Keep the prior directory and any active Vim buffer intact until the switch is complete.
