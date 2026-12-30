#!/usr/bin/env bash
set -euo pipefail

if [ ! -d /src ]; then
  echo "Expected repository mounted read-only at /src" >&2
  exit 2
fi

# Copy only product, test, build, and check inputs into a writable container workspace.
rm -rf /work/* /work/.[!.]* /work/..?* 2>/dev/null || true
for entry in package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json .oxfmtrc.json .oxlintrc.json README.md LICENSE.txt resources src tests scripts; do
  if [ -e "/src/$entry" ]; then
    cp -a "/src/$entry" "/work/$entry"
  fi
done

ln -s /opt/deps/node_modules /work/node_modules
ln -s /opt/vscode-test /work/.vscode-test

# Start an isolated virtual X11 display and lightweight window manager for reliable Electron focus.
Xvfb :99 -screen 0 1280x960x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!
cleanup() {
  if [ -n "${OPENBOX_PID:-}" ]; then kill "$OPENBOX_PID" 2>/dev/null || true; fi
  kill "$XVFB_PID" 2>/dev/null || true
}
trap cleanup EXIT

for _ in $(seq 1 50); do
  if [ -S /tmp/.X11-unix/X99 ]; then break; fi
  sleep 0.1
done

openbox >/tmp/openbox.log 2>&1 &
OPENBOX_PID=$!
sleep 0.2

run_with_dbus() {
  dbus-run-session -- "$@"
}

if [ "$#" -eq 0 ]; then
  set -- --suite-default
fi

mode="extension"
desktop_args=()
for arg in "$@"; do
  if [ "$arg" = "--package" ]; then
    mode="package"
    desktop_args+=("$arg")
  elif [ "$arg" != "--suite-default" ]; then
    desktop_args+=("$arg")
  fi
done

node scripts/build.mjs --tests
if [ "$mode" = "package" ]; then
  pnpm package
fi

run_with_dbus node scripts/test-desktop.mjs "${desktop_args[@]}"

if [ -d /out ] && [ -w /out ]; then
  for report in /work/artifacts/*-desktop.json; do
    if [ -f "$report" ]; then
      cp -f "$report" /out/
    fi
  done
fi
