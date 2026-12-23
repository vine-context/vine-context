#!/bin/sh
# Installs vine from its standalone bundle, which carries its own Node: the
# machine needs neither Node nor npm. macOS and Linux.
#
#   curl -fsSL https://github.com/vine-context/vine-context/releases/latest/download/install.sh | sh
#
# Each release carries this script beside its bundles (release.yml attaches
# both), so the one people run is the one those bundles were tested with.
#
# What it does: downloads the bundle for this platform from the GitHub release,
# checks its sha256, unpacks it to ~/.local/share/vine-context, links
# ~/.local/bin/vine to it, and then runs `vine setup`. Running it again
# replaces the installed bundle with the one it downloads.
#
# Vine keeps its data (contexts, and this machine's identity) in that same
# folder by default, beside the bundle. So the installer only ever replaces the
# bundle's own entries (VERSION, app, bin, runtime), never the folder.
#
# Settings (environment variables):
#   VINE_VERSION    install this release (e.g. 0.2.3) instead of the latest
#   VINE_BUNDLE     install this local .tar.gz instead of downloading; its
#                   .sha256 is checked when it lies beside it
#   VINE_HOME       where the bundle goes   (default ~/.local/share/vine-context)
#   VINE_BIN_DIR    where the `vine` link goes   (default ~/.local/bin)
#   VINE_NO_SETUP   set to 1 to skip `vine setup`

set -eu

REPO="vine-context/vine-context"
home=${VINE_HOME:-$HOME/.local/share/vine-context}
bin_dir=${VINE_BIN_DIR:-$HOME/.local/bin}

say() { printf '%s\n' "$*"; }
fail() { printf 'install: %s\n' "$*" >&2; exit 1; }

case $(uname -s) in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) fail "no bundle for $(uname -s) yet. With Node 20 or later: npx vine-context setup" ;;
esac
case $(uname -m) in
  arm64 | aarch64) arch=arm64 ;;
  x86_64 | amd64) arch=x64 ;;
  *) fail "no bundle for $(uname -m) yet. With Node 20 or later: npx vine-context setup" ;;
esac
name="vine-context-$os-$arch.tar.gz"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  else fail "neither sha256sum nor shasum is here, so the download can't be checked"
  fi
}

work=$(mktemp -d)
staged=
cleanup() {
  rm -rf "$work"
  if [ -n "$staged" ]; then rm -rf "$staged"; fi
}
trap cleanup EXIT

if [ -n "${VINE_BUNDLE:-}" ]; then
  [ -f "$VINE_BUNDLE" ] || fail "$VINE_BUNDLE is not a file"
  archive=$VINE_BUNDLE
  if [ -f "$VINE_BUNDLE.sha256" ]; then cp "$VINE_BUNDLE.sha256" "$work/sum"; fi
else
  command -v curl >/dev/null 2>&1 || fail "curl is needed to download the bundle"
  if [ -n "${VINE_VERSION:-}" ]; then
    base="https://github.com/$REPO/releases/download/v$VINE_VERSION"
  else
    base="https://github.com/$REPO/releases/latest/download"
  fi
  say "Downloading $base/$name"
  archive="$work/$name"
  curl -fL --progress-bar -o "$archive" "$base/$name" || fail "couldn't download $base/$name"
  curl -fsSL -o "$work/sum" "$base/$name.sha256" || fail "couldn't download $base/$name.sha256"
fi

if [ -f "$work/sum" ]; then
  expected=$(cut -d' ' -f1 "$work/sum")
  actual=$(sha256_of "$archive")
  [ "$expected" = "$actual" ] || fail "the bundle's sha256 is $actual, and $expected was expected. Nothing was installed."
else
  say "No .sha256 beside $archive: installing it unchecked."
fi

# Only ever replace a bundle. A folder that has none may hold vine's data, from
# a vine that npm installed: the bundle goes in beside it.
if [ ! -f "$home/VERSION" ]; then
  if [ -e "$home" ] && [ ! -d "$home" ]; then fail "$home is not a folder. Move it away, or set VINE_HOME to another place."; fi
  for part in app bin runtime; do
    if [ -e "$home/$part" ]; then
      fail "$home/$part exists and isn't part of a vine bundle. Move it away, or set VINE_HOME to another place."
    fi
  done
fi
# Only ever replace a `vine` that is a link into that folder.
link="$bin_dir/vine"
if [ -L "$link" ]; then
  case $(readlink "$link") in
    "$home"/*) ;;
    *) fail "$link links to $(readlink "$link"), not to this bundle. Remove it, or set VINE_BIN_DIR to another place." ;;
  esac
elif [ -e "$link" ]; then
  fail "$link is already there and isn't this bundle's. Remove it, or set VINE_BIN_DIR to another place."
fi

# Unpack beside the destination, so the swap is a rename on one filesystem.
mkdir -p "$(dirname "$home")" "$bin_dir"
staged="$home.new.$$"
rm -rf "$staged"
mkdir "$staged"
tar -xzf "$archive" -C "$staged"
[ -x "$staged/vine-context/bin/vine" ] || fail "the bundle has no vine-context/bin/vine. Nothing was installed."
"$staged/vine-context/bin/vine" --version >/dev/null || fail "the bundled vine doesn't run on this machine. Nothing was installed."

# Swap the bundle's entries one at a time, and leave everything else in $home
# alone: it is the person's data. VERSION goes last, so an install that is cut
# short is still known as a bundle, and running this again repairs it.
mkdir -p "$home" "$staged/previous"
restore() {
  for part in app bin runtime VERSION; do
    if [ -e "$staged/previous/$part" ]; then
      rm -rf "${home:?}/$part"
      mv "$staged/previous/$part" "$home/$part"
    fi
  done
  fail "couldn't put the bundle in $home. The earlier one is back in place."
}
for part in app bin runtime VERSION; do
  if [ -e "$home/$part" ]; then mv "$home/$part" "$staged/previous/$part" || restore; fi
  mv "$staged/vine-context/$part" "$home/$part" || restore
done
rm -rf "$staged"
staged=
ln -sf "$home/bin/vine" "$link"

say "Installed vine $(cat "$home/VERSION") in $home"
say "Linked $link"

on_path=$(command -v vine 2>/dev/null || true)
case ":$PATH:" in
  *":$bin_dir:"*)
    if [ -n "$on_path" ] && [ "$on_path" != "$link" ]; then
      say ""
      say "Another vine comes first on your PATH: $on_path"
      say "Remove that one (npm uninstall -g vine-context, if npm installed it), or it will keep being the one that runs."
    fi
    ;;
  *)
    say ""
    say "$bin_dir is not on your PATH. Add this line to your shell profile (~/.zshrc or ~/.bashrc), then open a new terminal:"
    say "  export PATH=\"$bin_dir:\$PATH\""
    ;;
esac

if [ "${VINE_NO_SETUP:-}" = "1" ]; then
  say ""
  say "Next: vine setup"
  exit 0
fi

# Piped from curl, stdin is the script itself: setup asks its questions on the terminal.
say ""
PATH="$bin_dir:$PATH"
export PATH
if [ -t 0 ]; then
  exec "$link" setup
elif (: </dev/tty) 2>/dev/null; then
  exec "$link" setup </dev/tty
else
  say "No terminal to ask on. Next: vine setup"
fi
