nsh := env("NSH_BIN", "nsh")

default:
    @just --list

alias b := build
alias d := dev

dev:
    {{nsh}} run --target macos

check:
    {{nsh}} check

test:
    {{nsh}} test

build:
    {{nsh}} package --target macos

build-all:
    ./build_releases.sh

clippy:
    cargo clippy --manifest-path ext/nook-native/Cargo.toml --all-targets
