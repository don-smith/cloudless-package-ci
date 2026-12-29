# Cloudless Package CI

Shared CI, release and install tooling for Cloudless Local Packages:

- [`cloudless-agent`](https://github.com/don-smith/cloudless-agent)
- [`cloudless-external-gateway`](https://github.com/don-smith/cloudless-external-gateway)
- [`cloudless-markdown-artifacts`](https://github.com/don-smith/cloudless-markdown-artifacts)
- [`cloudless-skillsets`](https://github.com/don-smith/cloudless-skillsets)

## Install a Package

Run this in a terminal, with the Package's repository name at the end:

```sh
curl -fsSL https://raw.githubusercontent.com/don-smith/cloudless-package-ci/main/install-package.sh | sh -s cloudless-agent
```

The script downloads the latest release for your computer, checks it against the release's `SHA256SUMS`, and asks which folder to install into. Press Enter to accept `~/cloudless/desktop/packages`, or type another path that starts with `/`, `~/` or `./`. The script creates the folder if needed and unzips the Package into `<folder>/<identity>/`. Then, in Cloudless, install the Package from that `<identity>` folder. To update, run the same command again, choose the same folder, and reload the Package in Cloudless.

Options, after the repository name:

| Option | Effect |
|---|---|
| `--headless` | Install the headless build and the Package's setup script (Linux only). The suggested folder is `~/cloudless/headless/packages`. |
| `--version <x.y.z>` | Install that release instead of the latest. |
| `--dir <folder>` | Install into this folder instead of asking for one. If it does not exist, the script asks before creating it. |
| `--yes` | Ask nothing: use the default folder or `--dir`, and create it if needed. |

Releases cover macOS on Apple silicon (`aarch64-apple-darwin`) and Linux on x86_64 (`x86_64-unknown-linux-gnu`).

### Install without the script

1. Download the zip for your computer from the Package repository's latest release.
2. Unzip it into `~/cloudless/desktop/packages/`, which gives `~/cloudless/desktop/packages/<identity>/`.
3. On macOS, clear the download quarantine. Otherwise Gatekeeper blocks the unsigned Backend when Cloudless starts it:

   ```sh
   xattr -dr com.apple.quarantine ~/cloudless/desktop/packages/<identity>
   ```

4. In Cloudless, install the Package from that folder.

The script skips step 3 because `curl` does not mark downloads as quarantined.

## Release a Package

Each Package repository calls the shared workflow from `.github/workflows/package.yml`:

```yaml
name: Package

on:
  push:
    branches: [main]
    tags: ["v*"]
  pull_request:
  workflow_dispatch:

jobs:
  package:
    uses: don-smith/cloudless-package-ci/.github/workflows/package.yml@main
    permissions:
      contents: write
```

| Trigger | What runs |
|---|---|
| Push to `main`, or a PR | Version check, then `npm test` on Linux. |
| **Run workflow** on `main` | `npm test`, `npm run build` and the zip checks on macOS and Linux, plus `npm run build:headless` where the Package has it. Publishes nothing. |
| A pushed `v<version>` tag | The same full run, then a GitHub Release. |

To release:

1. Set the same `version` in `cloudless.package.json`, `package.json`, and the two root `version` fields of `package-lock.json`. Edit them by hand: `npm version` also reformats `package.json`. Commit and push to `main`.
2. Run the workflow on `main` from the Actions tab and wait for it to pass.
3. Tag and push: `git tag v<x.y.z> && git push origin v<x.y.z>`.

The workflow refuses a tag that does not match both version fields. Never move a tag: if a tag's run fails, fix the problem and release a new version.

### Release assets

| Asset | When |
|---|---|
| `<identity>-<version>-aarch64-apple-darwin.zip` | Always |
| `<identity>-<version>-x86_64-unknown-linux-gnu.zip` | Always |
| `<identity>-<version>-x86_64-unknown-linux-gnu-headless.zip` | When `package.json` has `build:headless` |
| `<name>-setup` | When the build writes `dist/<name>-setup` |
| `SHA256SUMS` | Always |

Each zip holds one `<identity>/` folder. Before uploading, the workflow unzips each one and checks that its `cloudless.package.json` names only that zip's target, that the Backend's size and SHA-256 match the manifest, and that the Backend is executable. It also checks that a headless Backend does not link GTK.

## Develop

```sh
node --test "test/*.test.mjs"
sh -n install-package.sh
shellcheck --shell=sh install-package.sh
actionlint
```

Changes go straight to `main`. Package repositories use the workflow and the install script from `main`, so a change applies to their next run.
