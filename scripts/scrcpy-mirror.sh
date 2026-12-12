#!/bin/sh
# Launch an iPhone-Mirroring style scrcpy session (borderless, always on top).
# Works from a terminal too; the Control Center toggle uses the same flags.
exec scrcpy --window-borderless --always-on-top --window-title="macOS Mirroring" --stay-awake --turn-screen-off "$@"
