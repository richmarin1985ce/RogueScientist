#!/usr/bin/env bash
# Installs Rogue Scientist with one command:
#
#   curl -fsSL https://venkat-rj.github.io/RogueScientist/install.sh | bash
#
# It downloads the source to ~/.local/share/roguescientist (or updates it there), installs its packages with Bun
# (installing Bun first when it is missing) and links the command into ~/.local/bin. Run again, it updates.
# ROGUESCIENTIST_DIR and ROGUESCIENTIST_BIN choose other places.
#
# Everything is inside main, called on the last line, so a download cut short runs nothing.
set -euo pipefail

main() {
  # Pages fills this with the exact commit that passed macOS checks.
  local packaged_revision=""
  local revision="${ROGUESCIENTIST_REVISION:-$packaged_revision}" previous=""
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || fail "Use the installer from the project page or set ROGUESCIENTIST_REVISION to a full Git commit ID."
  local repo="https://github.com/Venkat-RJ/RogueScientist.git"
  local dir="${ROGUESCIENTIST_DIR:-$HOME/.local/share/roguescientist}"
  local bin="${ROGUESCIENTIST_BIN:-$HOME/.local/bin}"
  local link="$bin/roguescientist" bun new_bun="" new_path=""
  # Bun's own installer puts it under BUN_INSTALL when that is set, else under ~/.bun
  local bun_home="${BUN_INSTALL:-$HOME/.bun}"

  [ "$(uname -s)" = Darwin ] || fail "Rogue Scientist runs on macOS."
  command -v git >/dev/null 2>&1 || fail "git is needed. Install Apple's command line tools with: xcode-select --install"

  if command -v bun >/dev/null 2>&1; then
    bun="$(command -v bun)"
  elif [ -x "$bun_home/bin/bun" ]; then
    bun="$bun_home/bin/bun"
  else
    say "Installing Bun from bun.sh"
    curl -fsSL https://bun.sh/install | bash >/dev/null
    bun="$bun_home/bin/bun"
    [ -x "$bun" ] || fail "Bun did not install. See https://bun.sh"
    new_bun=1
  fi

  if [ -d "$dir/.git" ]; then
    [ "$(git -C "$dir" config --get remote.origin.url)" = "$repo" ] || fail "The install directory belongs to another repository. Set ROGUESCIENTIST_DIR to a different location."
    local edits
    edits="$(git -C "$dir" status --porcelain)"
    [ -z "$edits" ] || fail "The install directory has local changes. Nothing was updated."
    previous="$(git -C "$dir" rev-parse --verify HEAD 2>/dev/null || true)"
  else
    [ ! -e "$dir" ] || fail "$dir already exists. Set ROGUESCIENTIST_DIR to a different location."
    mkdir -p "$(dirname "$dir")"
    git init --quiet "$dir"
    git -C "$dir" remote add origin "$repo"
  fi

  say "Installing Rogue Scientist revision $revision"
  if [ "$previous" != "$revision" ]; then
    git -C "$dir" fetch --quiet --no-tags --depth 1 origin "$revision"
    git -C "$dir" checkout --quiet --detach "$revision"
  fi
  [ "$(git -C "$dir" rev-parse --verify HEAD)" = "$revision" ] || fail "The downloaded revision does not match."
  if ! (cd "$dir" && "$bun" install --frozen-lockfile --silent); then
    if [ -n "$previous" ] && [ "$previous" != "$revision" ]; then
      git -C "$dir" checkout --quiet --detach "$previous"
      (cd "$dir" && "$bun" install --frozen-lockfile --silent) || fail "Restored $previous but its packages could not be reinstalled."
      say "Restored revision $previous."
    fi
    fail "Package installation failed."
  fi
  if [ -n "$previous" ] && [ "$previous" != "$revision" ]; then
    say "To roll back, run this installer with ROGUESCIENTIST_REVISION=$previous."
  fi

  # a command of that name that is not this copy's is left alone
  if [ -L "$link" ] && [ "$(readlink "$link")" != "$dir/bin/roguescientist" ]; then
    fail "$link already points to $(readlink "$link"). Remove it to install here."
  elif [ -e "$link" ] && [ ! -L "$link" ]; then
    fail "$link already exists. Remove it to install here."
  fi
  mkdir -p "$bin"
  ln -sfn "$dir/bin/roguescientist" "$link"

  say ""
  say "Rogue Scientist is installed."
  # the folder of the command is added to the PATH of new terminals, once, as Bun's own installer does for Bun
  case ":$PATH:" in
    *":$bin:"*) ;;
    *)
      local rc line="export PATH=\"$bin:\$PATH\""
      case "${SHELL##*/}" in
        bash) rc="$HOME/.bash_profile" ;;
        *) rc="$HOME/.zshrc" ;;
      esac
      if [ -f "$rc" ] && grep -qF "$line" "$rc"; then
        say "$bin is on the PATH of new terminals (set in $rc)."
      else
        printf '\n# Rogue Scientist\n%s\n' "$line" >> "$rc"
        say "Added $bin to the PATH in $rc."
      fi
      new_path=1
      ;;
  esac
  [ -n "$new_path" ] && say "Open a new terminal so it finds roguescientist."
  [ -d /Applications/Ghostty.app ] || say "Rogue Scientist opens in the Ghostty terminal: https://ghostty.org/download"
  say "Start it with: roguescientist"
}

say() { printf '%s\n' "$*"; }
fail() { printf 'Rogue Scientist install: %s\n' "$*" >&2; exit 1; }

main "$@"
