#!/usr/bin/env bash
# Install macOS Control Center from a GitHub release.
# Usage: bash install.sh [latest|vMAJOR.MINOR.PATCH]
set -euo pipefail

readonly REPOSITORY='Keyunge/MacOs-CC-Gnome'
readonly UUID='macos-control-center@keyunge.dev'

usage() {
    printf 'Usage: %s [latest|vMAJOR.MINOR.PATCH]\n' "$0"
}

if [[ "${1:-}" == '-h' || "${1:-}" == '--help' ]]; then
    usage
    exit 0
fi

if (( $# > 1 )); then
    usage >&2
    exit 2
fi

version="${1:-latest}"
if [[ "$version" != 'latest' ]] &&
    [[ ! "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+[A-Za-z0-9.-]*$ ]]; then
    printf 'Invalid version tag: %s\n' "$version" >&2
    usage >&2
    exit 2
fi

for command_name in curl unzip gnome-extensions glib-compile-schemas; do
    if ! command -v "$command_name" >/dev/null 2>&1; then
        printf 'Required command not found: %s\n' "$command_name" >&2
        exit 1
    fi
done

temporary_directory="$(mktemp -d)"
bundle="$temporary_directory/extension.zip"
cleanup() {
    rm -f -- "$bundle"
    rmdir -- "$temporary_directory" 2>/dev/null || true
}
trap cleanup EXIT

# The release assets are not named the same in every tag, so take the first
# .zip asset from the release instead of hard-coding a file name.
if [[ "$version" == 'latest' ]]; then
    release_api="https://api.github.com/repos/$REPOSITORY/releases/latest"
    base_url="https://github.com/$REPOSITORY/releases/latest/download"
else
    release_api="https://api.github.com/repos/$REPOSITORY/releases/tags/$version"
    base_url="https://github.com/$REPOSITORY/releases/download/$version"
fi

download_url="$(
    curl --fail --location --silent --show-error --retry 3 \
        -H 'Accept: application/vnd.github+json' "$release_api" |
    grep -o 'https://[^"]*\.zip' |
    head -n 1
)"

if [[ -z "$download_url" ]]; then
    printf 'No .zip asset found for %s; trying the release download link.\n' \
        "$version" >&2
    download_url="$base_url/macos-control-center%40keyunge.dev-$version.zip"
fi

printf 'Downloading %s\n' "$download_url"
curl --fail --location --silent --show-error --retry 3 \
    "$download_url" --output "$bundle"
unzip -tqq "$bundle"

if ! unzip -p "$bundle" metadata.json |
    grep -Eq '"uuid"[[:space:]]*:[[:space:]]*"macos-control-center@keyunge\.dev"'; then
    printf 'Downloaded bundle is not the expected GNOME extension.\n' >&2
    exit 1
fi

gnome-extensions install --force "$bundle"

extension_directory="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
glib-compile-schemas "$extension_directory/schemas/"

if ! gnome-extensions list | grep -qx "$UUID"; then
    printf 'The extension is not visible to GNOME Shell yet. Sign out and in again.\n'
    exit 0
fi

gnome-extensions enable "$UUID" || true
printf 'Installed %s. Sign out and sign in again to load it.\n' "$UUID"
