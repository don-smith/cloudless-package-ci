#!/bin/sh
# Installs a Cloudless Local Package from its GitHub Release.
#
#   curl -fsSL https://raw.githubusercontent.com/don-smith/cloudless-package-ci/main/install-package.sh \
#     | sh -s <repository> [--headless] [--version <x.y.z>] [--dir <folder>] [--yes]
#
# Downloads the release zip for this computer, checks it against the release's SHA256SUMS and
# unzips it into the folder you choose, replacing an earlier install of the same Package. With
# --headless it also installs the Package's setup script beside it. curl does not mark downloads
# as quarantined, so macOS runs the Backend without an xattr step.
#
# Test seams: CLOUDLESS_INSTALL_BASE_URL (the releases URL), CLOUDLESS_INSTALL_UNAME_S,
# CLOUDLESS_INSTALL_UNAME_M and CLOUDLESS_INSTALL_TTY (where answers are read from).

set -eu
# Packages refuse to run below a group- or other-writable folder, so everything this script
# creates is private to you.
umask 077

OWNER=don-smith
REPOSITORIES="cloudless-agent cloudless-external-gateway cloudless-markdown-artifacts cloudless-skillsets"

usage() {
  cat <<EOF
Usage: install-package.sh <repository> [--headless] [--version <x.y.z>] [--dir <folder>] [--yes]

Repositories: $REPOSITORIES

  --headless         Install the headless build and its setup script (Linux only).
                     Suggested folder: ~/cloudless/headless/packages
  --version <x.y.z>  Install this release instead of the latest.
  --dir <folder>     Install into this folder instead of asking for one.
                     Suggested folder: ~/cloudless/desktop/packages
  --yes              Ask nothing: use the default folder or --dir, and create it if needed.
EOF
}

fail() {
  printf 'install-package: %s\n' "$*" >&2
  exit 1
}

say() {
  printf '%s\n' "$*" >&2
}

repository=""
headless=0
version=""
dir=""
yes=0
while [ $# -gt 0 ]; do
  case $1 in
    --headless) headless=1 ;;
    --version)
      [ $# -ge 2 ] || fail "--version needs a value"
      version=$2
      shift
      ;;
    --dir)
      [ $# -ge 2 ] || fail "--dir needs a value"
      dir=$2
      shift
      ;;
    --yes) yes=1 ;;
    -h | --help)
      usage
      exit 0
      ;;
    -*) fail "unknown option $1" ;;
    *)
      [ -z "$repository" ] || fail "name one repository; got \"$repository\" and \"$1\""
      repository=$1
      ;;
  esac
  shift
done

if [ -z "$repository" ]; then
  usage >&2
  exit 2
fi
case " $REPOSITORIES " in
  *" $repository "*) ;;
  *) fail "unknown repository \"$repository\"; choose one of: $REPOSITORIES" ;;
esac

os=${CLOUDLESS_INSTALL_UNAME_S:-$(uname -s)}
arch=${CLOUDLESS_INSTALL_UNAME_M:-$(uname -m)}
case "$os/$arch" in
  Darwin/arm64) target=aarch64-apple-darwin ;;
  Linux/x86_64) target=x86_64-unknown-linux-gnu ;;
  *) fail "no build for $os on $arch; releases cover macOS on Apple silicon and Linux on x86_64" ;;
esac
if [ "$headless" -eq 1 ] && [ "$os" != Linux ]; then
  fail "--headless is for Linux Hosts"
fi

for tool in curl unzip mktemp; do
  command -v "$tool" >/dev/null 2>&1 || fail "$tool is required"
done
if command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$1" | cut -d ' ' -f 1; }
elif command -v shasum >/dev/null 2>&1; then
  sha256() { shasum -a 256 "$1" | cut -d ' ' -f 1; }
else
  fail "sha256sum or shasum is required"
fi

if [ -n "${CLOUDLESS_INSTALL_BASE_URL:-}" ]; then
  base=$CLOUDLESS_INSTALL_BASE_URL
  protocols="=https,file"
else
  base="https://github.com/$OWNER/$repository/releases"
  protocols="=https"
fi

fetch() {
  curl --proto "$protocols" -fsSL -o "$2" "$1" || fail "could not download $1"
}

if [ -z "$version" ]; then
  # /releases/latest redirects to /releases/tag/v<version>; no API call or token needed.
  latest=$(curl --proto "$protocols" -fsSL -o /dev/null -w '%{url_effective}' "$base/latest") ||
    fail "could not find the latest release of $repository"
  version=${latest##*/}
fi
version=${version#v}
case $version in
  '' | *[!0-9.]* | .* | *. | *..*) fail "\"$version\" is not a release version (x.y.z)" ;;
esac

work=$(mktemp -d)
stage=""
cleanup() {
  rm -rf "$work"
  if [ -n "$stage" ]; then rm -rf "$stage"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

download="$base/download/v$version"
fetch "$download/SHA256SUMS" "$work/SHA256SUMS"

# The one asset in SHA256SUMS whose name ends with the given suffix.
asset_ending() {
  matches=$(awk -v suffix="$1" '{ name = $2; sub(/^\*/, "", name); if (length(name) >= length(suffix) && substr(name, length(name) - length(suffix) + 1) == suffix) print name }' "$work/SHA256SUMS")
  count=$(printf '%s' "$matches" | grep -c . || true)
  if [ "$count" -gt 1 ]; then fail "release v$version lists several assets ending in $1"; fi
  printf '%s' "$matches"
}

zip_name=""
if [ "$headless" -eq 1 ]; then zip_name=$(asset_ending "-$version-$target-headless.zip"); fi
if [ -z "$zip_name" ]; then zip_name=$(asset_ending "-$version-$target.zip"); fi
[ -n "$zip_name" ] || fail "release v$version of $repository has no build for $target"

expected_hash() {
  awk -v name="$1" '{ n = $2; sub(/^\*/, "", n); if (n == name) print $1 }' "$work/SHA256SUMS"
}

download_checked() {
  fetch "$download/$1" "$work/$1"
  actual=$(sha256 "$work/$1")
  [ "$actual" = "$(expected_hash "$1")" ] || fail "$1 does not match SHA256SUMS; nothing was installed"
}

download_checked "$zip_name"
setup_name=""
if [ "$headless" -eq 1 ]; then
  setup_name=$(asset_ending "-setup")
  if [ -n "$setup_name" ]; then download_checked "$setup_name"; fi
fi

tty=${CLOUDLESS_INSTALL_TTY:-/dev/tty}
chosen=0
if [ -z "$dir" ]; then
  if [ "$headless" -eq 1 ]; then dir="$HOME/cloudless/headless/packages"; else dir="$HOME/cloudless/desktop/packages"; fi
  if [ "$yes" -eq 0 ] && (: <"$tty") 2>/dev/null; then
    exec 3<"$tty"
    while [ "$chosen" -eq 0 ]; do
      printf 'Install into which folder? Press Enter for the default.\n[%s] ' "$dir" >&2
      answer=""
      read -r answer <&3 || [ -n "$answer" ] || fail "no folder chosen; nothing was installed"
      chosen=1
      # A bare word is asked again, so that a habitual "y" or "n" does not become a folder name.
      case $answer in
        '') ;;
        /*) dir=$answer ;;
        '~') dir=$HOME ;;
        '~/'*) dir=$HOME/${answer#??} ;;
        . | .. | ./* | ../*) dir=$PWD/$answer ;;
        *)
          say "Enter a path that starts with /, ~/ or ./"
          chosen=0
          ;;
      esac
    done
    exec 3<&-
  fi
fi
if [ ! -d "$dir" ]; then
  if [ "$yes" -eq 1 ] || [ "$chosen" -eq 1 ]; then
    :
  elif (: <"$tty") 2>/dev/null; then
    printf '%s does not exist. Create it? [y/N] ' "$dir" >&2
    answer=""
    read -r answer <"$tty" || true
    case $answer in
      y | Y | yes | YES | Yes) ;;
      *) fail "did not create $dir; nothing was installed" ;;
    esac
  else
    fail "$dir does not exist; rerun with --yes to create it, or choose another folder with --dir"
  fi
  mkdir -p "$dir" || fail "could not create $dir"
fi

# Unzip beside the destination so the final step is a rename on the same file system.
stage=$(mktemp -d "$dir/.install.XXXXXX")
mkdir "$stage/new"
unzip -q "$work/$zip_name" -d "$stage/new" || fail "could not unzip $zip_name"
set -- "$stage/new"/* "$stage/new"/.[!.]*
top=""
for entry in "$@"; do
  [ -e "$entry" ] || continue
  [ -z "$top" ] || fail "$zip_name holds more than one folder"
  top=$entry
done
identity=${top##*/}
case $identity in
  '' | *[!a-z0-9.-]*) fail "$zip_name does not hold a single Package folder" ;;
esac
if [ ! -d "$top" ] || [ ! -f "$top/cloudless.package.json" ]; then
  fail "$zip_name does not hold a Package folder"
fi

if [ -e "$dir/$identity" ]; then
  mv "$dir/$identity" "$stage/old" || fail "could not move the earlier install of $identity aside"
  replaced=1
else
  replaced=0
fi
if ! mv "$top" "$dir/$identity"; then
  if [ "$replaced" -eq 1 ]; then mv "$stage/old" "$dir/$identity"; fi
  fail "could not install $identity into $dir"
fi

if [ -n "$setup_name" ]; then
  cp "$work/$setup_name" "$stage/$setup_name"
  chmod 0755 "$stage/$setup_name"
  mv "$stage/$setup_name" "$dir/$setup_name"
fi

# A Package such as External Gateway refuses to run when a folder above its Backend, other than
# one owned by root, is group- or other-writable. Point out any such folder; change nothing.
folder=$(cd "$dir" && pwd -P)
while :; do
  if [ -n "$(find "$folder" -prune ! -user root \( -perm -020 -o -perm -002 \) -print 2>/dev/null)" ]; then
    say "warning: $folder is group- or other-writable, so some Packages will refuse to run. Fix it with: chmod go-w '$folder'"
  fi
  [ "$folder" != / ] || break
  folder=$(dirname "$folder")
done

say "Installed $identity $version for $target into $dir/$identity"
if [ -n "$setup_name" ]; then
  say "Installed the setup script $dir/$setup_name"
  say "Next: $dir/$setup_name --print-template <answers file>, fill it in, then run it with --answers <answers file>."
elif [ "$replaced" -eq 1 ]; then
  say "Next: reload $identity in Cloudless."
else
  say "Next: in Cloudless, install the Package from $dir/$identity."
fi
