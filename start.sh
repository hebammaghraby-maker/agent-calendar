#!/usr/bin/env bash
# Linux / WSL launcher (same as start.command, which macOS can double-click).
exec "$(dirname "$0")/start.command" "$@"
