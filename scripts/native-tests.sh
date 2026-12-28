#!/bin/sh
# Checks native code that needs no app: compiles its files with tests/native/ and runs that.
set -eu
cd "$(dirname "$0")/.."
out=build/native-tests
mkdir -p "$out/home"
swiftc -swift-version 5 -o "$out/run" tests/native/*.swift \
  macos/sol-macOS/lib/QRGenerator.swift macos/sol-macOS/lib/ShellHelper.swift
# Scripts run in a login shell: without the user's own zsh files.
ZDOTDIR="$PWD/$out/home" "$out/run"
