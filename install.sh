#!/usr/bin/env bash
set -euo pipefail

readonly REPOSITORY='Keyunge/MacOs-CC-Gnome'
readonly UUID='macos-control-center@keyunge.dev'
readonly ASSET='macos-control-center%40keyunge.dev.shell-extension.zip'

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
    [[ ! "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    printf 'Invalid version tag: %s\n' "$version" >&2
    usage >&2
    exit 2
fi

for command_name in curl unzip gnome-extensions; do
    if ! command -v "$command_name" >/dev/null 2>&1; then
        printf 'Required command not found: %s\n' "$command_name" >&2
        exit 1
    fi
done

temporary_directory="$(mktemp -d)"
bundle="$temporary_directory/extension.zip"
cleanup() {
    rm -f -- "$bundle"
    rmdir -- "$temporary_directory"
}
trap cleanup EXIT

if [[ "$version" == 'latest' ]]; then
    download_url="https://github.com/$REPOSITORY/releases/latest/download/$ASSET"
else
    download_url="https://github.com/$REPOSITORY/releases/download/$version/$ASSET"
fi

curl --fail --location --silent --show-error --retry 3 \
    "$download_url" --output "$bundle"
unzip -tqq "$bundle"
if ! unzip -p "$bundle" metadata.json |
    grep -Eq '"uuid"[[:space:]]*:[[:space:]]*"macos-control-center@keyunge\.dev"'; then
    printf 'Downloaded bundle is not the expected GNOME extension.\n' >&2
    exit 1
fi

gnome-extensions install --force "$bundle"
gnome-extensions enable "$UUID"
printf 'Installed and enabled %s (%s).\n' "$UUID" "$version"
printf 'On Wayland, sign out and back in to load the updated extension.\n'
