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
# ~/.local/bin/vine to it, offers to add that folder to your PATH, and then
# runs `vine setup`. Running it again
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
#   VINE_NO_PATH    set to 1 to leave your shell's profile alone
#   VINE_NO_SETUP   set to 1 to skip `vine setup`
#   NO_COLOR        set to anything for no colour

set -eu

REPO="vine-context/vine-context"
home=${VINE_HOME:-$HOME/.local/share/vine-context}
bin_dir=${VINE_BIN_DIR:-$HOME/.local/bin}

# How it looks: on a terminal, each step is one line that moves while it works
# and ends in a mark. Anywhere else (a pipe, CI, TERM=dumb), only whole lines.
live='' green='' dim='' plain=''
esc=$(printf '\033')
if [ -t 1 ] && [ "${TERM:-dumb}" != dumb ] && [ -z "${CI:-}" ]; then live=1; fi
if [ -n "$live" ] && [ -z "${NO_COLOR:-}" ]; then green="${esc}[32m" dim="${esc}[2m" plain="${esc}[0m"; fi
case "${LC_ALL:-${LC_CTYPE:-${LANG:-}}}" in
  *[Uu][Tt][Ff]*) tick='✓' full='█' empty='░' frames='◒ ◐ ◓ ◑' ;;
  *) tick='ok' full='#' empty='-' frames='- \ | /' ;;
esac

say() { printf '%s\n' "$*"; }
# Goes back over the live line.
over() { if [ -n "$live" ]; then printf '\r%s[K' "$esc"; fi; }
fail() { over; printf 'install: %s\n' "$*" >&2; exit 1; }
# A finished step, and a word more about it.
ok() { over; if [ -n "$live" ]; then say "  $green$tick$plain  $1${2:+ $dim$2$plain}"; else say "ok    $1${2:+ $2}"; fi; }
nap() { sleep 0.1 2>/dev/null || sleep 1; }

# Runs a command (after $1, what to call it) with a spinner. What it prints is
# kept in $work/log, and its exit code is returned.
job=''
working() {
  doing=$1
  shift
  "$@" >"$work/log" 2>&1 &
  job=$!
  if [ -z "$live" ]; then say "...   $doing"; fi
  while [ -n "$live" ] && kill -0 "$job" 2>/dev/null; do
    for frame in $frames; do
      printf '\r  %s%s%s  %s...%s[K' "$green" "$frame" "$plain" "$doing" "$esc"
      nap
    done
  done
  finish
}
# Waits for the job, and returns its exit code.
finish() {
  code=0
  wait "$job" || code=$?
  job=
  return "$code"
}

# Downloads $1 to $2, with a bar. The size comes from the download's own
# headers: GitHub's storage refuses to be asked for it on its own.
download() {
  : >"$2"
  : >"$work/headers"
  curl -fsSL -D "$work/headers" -o "$2" "$1" 2>"$work/log" &
  job=$!
  if [ -z "$live" ]; then say "...   Downloading $1"; fi
  total=0
  while [ -n "$live" ] && kill -0 "$job" 2>/dev/null; do
    if [ "$total" -eq 0 ]; then
      total=$(tr -d '\r' <"$work/headers" | awk '/^HTTP/ { s = 0 } tolower($1) == "content-length:" { s = $2 } END { print s + 0 }')
    fi
    have=$(wc -c <"$2")
    if [ "$total" -gt 1048576 ]; then
      done_=$((have * 20 / total)) bar='' i=0
      while [ "$i" -lt 20 ]; do
        if [ "$i" -lt "$done_" ]; then bar="$bar$full"; else bar="$bar$empty"; fi
        i=$((i + 1))
      done
      printf '\r  Downloading %s%s%s %s of %s MB%s[K' "$green" "$bar" "$plain" "$((have / 1048576))" "$((total / 1048576))" "$esc"
    else
      printf '\r  Downloading...%s[K' "$esc"
    fi
    nap
  done
  finish
}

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
  # A job in the background doesn't hear Ctrl-C itself.
  if [ -n "$job" ]; then kill "$job" 2>/dev/null || true; fi
  if [ -n "$live" ]; then printf '%s[?25h' "$esc"; fi
  rm -rf "$work"
  if [ -n "$staged" ]; then rm -rf "$staged"; fi
}
trap cleanup EXIT
trap 'over; say "Stopped."; exit 130' INT
trap 'exit 143' TERM
if [ -n "$live" ]; then printf '\n%s[?25l' "$esc"; fi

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
  archive="$work/$name"
  download "$base/$name" "$archive" || fail "couldn't download $base/$name ($(tail -n 1 "$work/log"))"
  curl -fsSL -o "$work/sum" "$base/$name.sha256" || fail "couldn't download $base/$name.sha256"
  ok "Downloaded Vine" "($(($(wc -c <"$archive") / 1048576)) MB)"
fi

if [ -f "$work/sum" ]; then
  expected=$(cut -d' ' -f1 "$work/sum")
  actual=$(sha256_of "$archive")
  [ "$expected" = "$actual" ] || fail "the bundle's sha256 is $actual, and $expected was expected. Nothing was installed."
  ok "Checked the download"
else
  over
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
working "Unpacking" tar -xzf "$archive" -C "$staged" || fail "couldn't unpack the bundle ($(tail -n 1 "$work/log")). Nothing was installed."
[ -x "$staged/vine-context/bin/vine" ] || fail "the bundle has no vine-context/bin/vine. Nothing was installed."
working "Trying it" "$staged/vine-context/bin/vine" --version || fail "the bundled vine doesn't run on this machine. Nothing was installed."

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

# "~/x" for a path in the home folder.
# shellcheck disable=SC2088
short() { case $1 in "$HOME"/*) printf '~/%s' "${1#"$HOME"/}" ;; *) printf '%s' "$1" ;; esac; }
ok "Installed vine $(cat "$home/VERSION")" "($(short "$home"))"

# Piped from curl, stdin is the script itself: questions are asked on the terminal.
tty=
if [ -t 0 ]; then tty=stdin; elif (: </dev/tty) 2>/dev/null; then tty=dev; fi

# The profile that this person's shell reads, and the line for it.
profile='' path_line="export PATH=\"$bin_dir:\$PATH\""
case ${SHELL:-} in
  */zsh) profile="${ZDOTDIR:-$HOME}/.zshrc" ;;
  */bash) if [ "$os" = darwin ]; then profile="$HOME/.bash_profile"; else profile="$HOME/.bashrc"; fi ;;
  */fish) profile="${XDG_CONFIG_HOME:-$HOME/.config}/fish/config.fish" path_line="fish_add_path \"$bin_dir\"" ;;
esac

# What is left for the person to do, said last.
left=
on_path=$(command -v vine 2>/dev/null || true)
case ":$PATH:" in
  *":$bin_dir:"*)
    if [ -n "$on_path" ] && [ "$on_path" != "$link" ]; then
      left="Another vine comes first on your PATH: $on_path
Remove that one (npm uninstall -g vine-context, if npm installed it), or it will keep being the one that runs."
    fi
    ;;
  *)
    left="Your terminal can't find vine yet: $(short "$bin_dir") is not on your PATH.
Add this line to your shell profile${profile:+ ($(short "$profile"))}, then open a new terminal:

  $path_line"
    if [ -n "$profile" ] && [ -f "$profile" ] && grep -qF "$path_line" "$profile"; then
      left="Open a new terminal, so it finds vine."
    elif [ -n "$profile" ] && [ -n "$tty" ] && [ "${VINE_NO_PATH:-}" != 1 ] && [ "${VINE_NO_SETUP:-}" != 1 ]; then
      if [ -n "$live" ]; then printf '%s[?25h' "$esc"; fi
      printf '\n  Add vine to your PATH, in %s? [Y/n] ' "$(short "$profile")"
      answer=n
      if [ "$tty" = stdin ]; then read -r answer || answer=n; else read -r answer </dev/tty || answer=n; fi
      case $answer in
        [Nn]*) ;;
        *)
          if mkdir -p "$(dirname "$profile")" && printf '\n# Added by the Vine Context installer\n%s\n' "$path_line" >>"$profile"; then
            ok "Added vine to your PATH" "($(short "$profile"))"
            left="Open a new terminal, so it finds vine."
          fi
          ;;
      esac
    fi
    ;;
esac
remind() {
  if [ -z "$left" ]; then return; fi
  if [ -n "$live" ]; then say "$left" | sed 's/^\(.\)/   \1/'; else say "$left"; fi
}

if [ "${VINE_NO_SETUP:-}" = "1" ] || [ -z "$tty" ]; then
  say ""
  remind
  if [ -n "$left" ]; then say ""; fi
  say "Next: vine setup"
  exit 0
fi

say ""
PATH="$bin_dir:$PATH"
export PATH
if [ -n "$live" ]; then printf '%s[?25h' "$esc"; fi
trap - INT
code=0
if [ "$tty" = stdin ]; then "$link" setup || code=$?; else "$link" setup </dev/tty || code=$?; fi
if [ -n "$left" ] && [ -z "$live" ]; then say ""; fi
remind
if [ -n "$left" ] && [ -n "$live" ]; then say ""; fi
exit "$code"
