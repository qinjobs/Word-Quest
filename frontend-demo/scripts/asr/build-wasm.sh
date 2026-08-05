#!/usr/bin/env bash

set -Eeuo pipefail

CURRENT_STAGE="bootstrap"
trap 'status=$?; printf "ASR_WASM_BUILD_FAILED stage=%s line=%s exit=%s\n" "$CURRENT_STAGE" "$LINENO" "$status" >&2; exit "$status"' ERR
trap 'exit 130' INT
trap 'exit 143' TERM

PINNED_SOURCE_COMMIT="142807252687d81b40d6315f23470a1512a00de3"
PINNED_EMSCRIPTEN_IMAGE="emscripten/emsdk:4.0.23@sha256:86537645c51e44899812d29820ee3b64b96c321ebb2aba4416a04ceeb1bcde62"
SOURCE_REPOSITORY="https://github.com/k2-fsa/sherpa-onnx.git"

SCRIPT_DIRECTORY="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
FRONTEND_ROOT="$(cd -- "$SCRIPT_DIRECTORY/../.." && pwd -P)"
CACHE_ROOT="$FRONTEND_ROOT/.asr-cache"
TOOLS_ROOT="$CACHE_ROOT/tools"
SOURCE_PARENT="$CACHE_ROOT/source"
SOURCE_ROOT="$SOURCE_PARENT/sherpa-onnx"
LOCK_PATH="$FRONTEND_ROOT/asr/sherpa-onnx.lock.json"
BUILD_LOCK_DIRECTORY="$CACHE_ROOT/build-wasm.lock"
BUILD_LOCK_HELD=0
BUILD_LOCK_IDENTITY=""
SOURCE_CLEANUP_REQUIRED=0
PUBLISH_CLEANUP_REQUIRED=0
PUBLISH_STAGING_DIRECTORY=""
PUBLISH_FINAL_DIRECTORY=""
PUBLISH_BACKUP_DIRECTORY=""
PUBLISH_STAGING_IDENTITY=""
PUBLISH_BACKUP_IDENTITY=""
PUBLISH_COMMIT_MARKER=""
RENAME_NOREPLACE_HELPER=""
RENAME_HELPER_IDENTITY=""
RENAME_HELPER_CLEANUP_REQUIRED=0

quarantine_owned_directory() {
  local directory="$1"
  local expected_identity="$2"
  ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
  ASR_OWNED_DIRECTORY="$directory" \
  ASR_OWNED_DIRECTORY_IDENTITY="$expected_identity" \
  ASR_RENAME_NOREPLACE_HELPER="$RENAME_NOREPLACE_HELPER" \
  node --input-type=module <<'NODE' || return $?
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const verifierUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'verify-wasm-build.mjs'),
).href;
const { createRenameNoReplace, quarantineAndRemoveOwnedDirectory } = await import(verifierUrl);
const renameNoReplace = await createRenameNoReplace(process.env.ASR_RENAME_NOREPLACE_HELPER);
await quarantineAndRemoveOwnedDirectory({
  directory: process.env.ASR_OWNED_DIRECTORY,
  expectedIdentity: process.env.ASR_OWNED_DIRECTORY_IDENTITY,
  renameNoReplace,
});
NODE
}

release_build_lock() {
  if [[ "$BUILD_LOCK_HELD" -eq 1 ]]; then
    if ! quarantine_owned_directory "$BUILD_LOCK_DIRECTORY" "$BUILD_LOCK_IDENTITY"; then
      printf 'failed to release build lock: %s\n' "$BUILD_LOCK_DIRECTORY" >&2
      return 1
    fi
    BUILD_LOCK_HELD=0
  fi
  return 0
}

cleanup_source_checkout() {
  if [[ "$SOURCE_CLEANUP_REQUIRED" -ne 1 ]]; then
    return 0
  fi
  local canonical_source git_root source_head
  canonical_source="$(cd -- "$SOURCE_ROOT" && pwd -P)" || return 1
  git_root="$(git -C "$SOURCE_ROOT" rev-parse --show-toplevel)" || return 1
  git_root="$(cd -- "$git_root" && pwd -P)" || return 1
  if [[ "$git_root" != "$canonical_source" ]]; then
    printf 'refusing source cleanup outside exact checkout: expected %s, got %s\n' \
      "$canonical_source" "$git_root" >&2
    return 1
  fi
  source_head="$(git -C "$SOURCE_ROOT" rev-parse HEAD)" || return 1
  if [[ "$source_head" != "$PINNED_SOURCE_COMMIT" ]]; then
    printf 'refusing source cleanup at unexpected HEAD: expected %s, got %s\n' \
      "$PINNED_SOURCE_COMMIT" "$source_head" >&2
    return 1
  fi
  git -C "$SOURCE_ROOT" reset --hard "$PINNED_SOURCE_COMMIT" || return 1
  if ! source_is_exact_git_root; then
    printf 'refusing git clean after source root changed during cleanup\n' >&2
    return 1
  fi
  git -C "$SOURCE_ROOT" clean -ffdx || return 1
  if [[ "$(git -C "$SOURCE_ROOT" rev-parse HEAD)" != "$PINNED_SOURCE_COMMIT" ]]; then
    printf 'source HEAD changed during EXIT cleanup\n' >&2
    return 1
  fi
  if [[ -n "$(git -C "$SOURCE_ROOT" status --porcelain=v1 --untracked-files=all)" ]]; then
    printf 'source checkout remains dirty after EXIT cleanup\n' >&2
    return 1
  fi
  SOURCE_CLEANUP_REQUIRED=0
  return 0
}

cleanup_runtime_publication() {
  if [[ "$PUBLISH_CLEANUP_REQUIRED" -ne 1 ]]; then
    return 0
  fi
  ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
  ASR_PUBLISH_STAGING="$PUBLISH_STAGING_DIRECTORY" \
  ASR_PUBLISH_FINAL="$PUBLISH_FINAL_DIRECTORY" \
  ASR_PUBLISH_BACKUP="$PUBLISH_BACKUP_DIRECTORY" \
  ASR_PUBLISH_STAGING_IDENTITY="$PUBLISH_STAGING_IDENTITY" \
  ASR_PUBLISH_BACKUP_IDENTITY="$PUBLISH_BACKUP_IDENTITY" \
  ASR_PUBLISH_COMMIT_MARKER="$PUBLISH_COMMIT_MARKER" \
  ASR_RENAME_NOREPLACE_HELPER="$RENAME_NOREPLACE_HELPER" \
  node --input-type=module <<'NODE' || return $?
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const verifierUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'verify-wasm-build.mjs'),
).href;
const { createRenameNoReplace, recoverWasmPublication } = await import(verifierUrl);
const renameNoReplace = await createRenameNoReplace(process.env.ASR_RENAME_NOREPLACE_HELPER);
await recoverWasmPublication({
  stagingDir: process.env.ASR_PUBLISH_STAGING,
  finalDir: process.env.ASR_PUBLISH_FINAL,
  backupDir: process.env.ASR_PUBLISH_BACKUP,
  stagingIdentity: process.env.ASR_PUBLISH_STAGING_IDENTITY,
  backupIdentity: process.env.ASR_PUBLISH_BACKUP_IDENTITY,
  commitMarkerPath: process.env.ASR_PUBLISH_COMMIT_MARKER,
  renameNoReplace,
});
NODE
  PUBLISH_CLEANUP_REQUIRED=0
}

cleanup_rename_helper() {
  if [[ "$RENAME_HELPER_CLEANUP_REQUIRED" -ne 1 ]]; then
    return 0
  fi
  quarantine_owned_directory \
    "$(dirname -- "$RENAME_NOREPLACE_HELPER")" \
    "$RENAME_HELPER_IDENTITY" || return $?
  RENAME_HELPER_CLEANUP_REQUIRED=0
}

cleanup_on_exit() {
  local primary_status="${1:-0}"
  local cleanup_status=0 current_status
  trap - ERR EXIT INT TERM
  set +e
  cleanup_runtime_publication
  current_status=$?
  if [[ "$current_status" -ne 0 && "$cleanup_status" -eq 0 ]]; then
    cleanup_status="$current_status"
  fi
  cleanup_source_checkout
  current_status=$?
  if [[ "$current_status" -ne 0 && "$cleanup_status" -eq 0 ]]; then
    cleanup_status="$current_status"
  fi
  release_build_lock
  current_status=$?
  if [[ "$current_status" -ne 0 && "$cleanup_status" -eq 0 ]]; then
    cleanup_status="$current_status"
  fi
  # The helper directory is private to this process and does not require lock
  # protection, so it is cleaned after releasing the last shared resource.
  cleanup_rename_helper
  current_status=$?
  if [[ "$current_status" -ne 0 && "$cleanup_status" -eq 0 ]]; then
    cleanup_status="$current_status"
  fi
  if [[ "$primary_status" -ne 0 ]]; then
    exit "$primary_status"
  fi
  exit "$cleanup_status"
}
trap 'cleanup_on_exit "$?"' EXIT

log_stage() {
  printf 'asr-wasm stage=%s %s\n' "$CURRENT_STAGE" "$*"
}

require_command() {
  local command_name="$1"
  if ! command -v "$command_name" >/dev/null 2>&1; then
    printf 'required command not found: %s\n' "$command_name" >&2
    return 127
  fi
}

compile_rename_noreplace_helper() {
  local helper_directory platform architecture
  platform="$(uname -s)"
  architecture="$(uname -m)"
  mkdir -p -- "$TOOLS_ROOT"
  if [[ -L "$TOOLS_ROOT" || ! -d "$TOOLS_ROOT" ]]; then
    printf 'ASR tool cache must be a real directory: %s\n' "$TOOLS_ROOT" >&2
    return 1
  fi
  helper_directory="$(mktemp -d \
    "$TOOLS_ROOT/rename-no-replace-v1-$platform-$architecture.XXXXXX")"
  RENAME_NOREPLACE_HELPER="$helper_directory/rename-no-replace"
  RENAME_HELPER_IDENTITY="$(ASR_DIRECTORY="$helper_directory" node --input-type=module <<'NODE'
import fs from 'node:fs/promises';
const stats = await fs.lstat(process.env.ASR_DIRECTORY);
if (stats.isSymbolicLink() || !stats.isDirectory()) {
  throw new Error('rename helper directory must be a real directory');
}
process.stdout.write(`${stats.dev}:${stats.ino}`);
NODE
)"
  RENAME_HELPER_CLEANUP_REQUIRED=1
  cc -std=c11 -Wall -Wextra -Werror -x c -o "$RENAME_NOREPLACE_HELPER" - <<'RENAME_NOREPLACE_C'
#if defined(__APPLE__)
#define _DARWIN_C_SOURCE
#elif defined(__linux__)
#define _GNU_SOURCE
#else
#error "rename-no-replace helper supports only Darwin and Linux"
#endif

#include <errno.h>
#include <stdio.h>
#include <string.h>

#if defined(__linux__)
#include <fcntl.h>
#include <linux/fs.h>
#include <sys/syscall.h>
#include <unistd.h>
#endif

int main(int argc, char **argv) {
  int result;
  if (argc != 3) {
    fprintf(stderr, "usage: rename-no-replace SOURCE DESTINATION\n");
    return 64;
  }
#if defined(__APPLE__)
  result = renamex_np(argv[1], argv[2], RENAME_EXCL);
#elif defined(__linux__)
  result = (int)syscall(
      SYS_renameat2,
      AT_FDCWD,
      argv[1],
      AT_FDCWD,
      argv[2],
      RENAME_NOREPLACE);
#endif
  if (result != 0) {
    fprintf(
        stderr,
        "rename-no-replace %s -> %s failed: %s\n",
        argv[1],
        argv[2],
        strerror(errno));
    return 1;
  }
  return 0;
}
RENAME_NOREPLACE_C
  chmod 700 "$RENAME_NOREPLACE_HELPER"
  if [[ -L "$RENAME_NOREPLACE_HELPER" || ! -f "$RENAME_NOREPLACE_HELPER" || ! -x "$RENAME_NOREPLACE_HELPER" ]]; then
    printf 'compiled rename-no-replace helper is not a regular executable: %s\n' \
      "$RENAME_NOREPLACE_HELPER" >&2
    return 1
  fi
}

remove_incomplete_source() {
  if [[ "$SOURCE_ROOT" != "$SOURCE_PARENT/sherpa-onnx" || "$SOURCE_PARENT" != "$CACHE_ROOT/source" ]]; then
    printf 'refusing to remove unresolved source path: %s\n' "$SOURCE_ROOT" >&2
    return 1
  fi
  if [[ -e "$SOURCE_ROOT" || -L "$SOURCE_ROOT" ]]; then
    log_stage "removing incomplete source checkout $SOURCE_ROOT"
    ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
    ASR_INCOMPLETE_SOURCE="$SOURCE_ROOT" \
    ASR_RENAME_NOREPLACE_HELPER="$RENAME_NOREPLACE_HELPER" \
    node --input-type=module <<'NODE'
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const verifierUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'verify-wasm-build.mjs'),
).href;
const { createRenameNoReplace, quarantineAndRemoveOwnedDirectory } = await import(verifierUrl);
const renameNoReplace = await createRenameNoReplace(process.env.ASR_RENAME_NOREPLACE_HELPER);
await quarantineAndRemoveOwnedDirectory({
  directory: process.env.ASR_INCOMPLETE_SOURCE,
  renameNoReplace,
});
NODE
  fi
}

source_is_exact_git_root() {
  local canonical_source git_root
  [[ -d "$SOURCE_ROOT" && ! -L "$SOURCE_ROOT" ]] || return 1
  canonical_source="$(cd -- "$SOURCE_ROOT" && pwd -P)" || return 1
  git_root="$(git -C "$SOURCE_ROOT" rev-parse --show-toplevel 2>/dev/null)" || return 1
  git_root="$(cd -- "$git_root" && pwd -P)" || return 1
  [[ "$git_root" == "$canonical_source" ]]
}

assert_exact_source_git_root() {
  if ! source_is_exact_git_root; then
    printf 'source checkout is not its exact Git top-level: %s\n' "$SOURCE_ROOT" >&2
    return 1
  fi
}

ensure_exact_source_checkout() {
  if ! source_is_exact_git_root; then
    log_stage "source path is incomplete or inherits another worktree; replacing it"
    remove_incomplete_source
    clone_source
  fi
  assert_exact_source_git_root
}

clone_source() {
  local attempt
  local status=1
  for attempt in 1 2 3; do
    CURRENT_STAGE="source-clone-attempt-$attempt"
    log_stage "cloning $SOURCE_REPOSITORY"
    if git clone --filter=blob:none --no-checkout "$SOURCE_REPOSITORY" "$SOURCE_ROOT"; then
      return 0
    else
      status=$?
    fi
    printf 'git clone attempt %s/3 failed with exit %s\n' "$attempt" "$status" >&2
    remove_incomplete_source
  done
  return "$status"
}

fetch_source_commit() {
  local attempt
  local status=1
  for attempt in 1 2 3; do
    assert_exact_source_git_root || return 1
    CURRENT_STAGE="source-fetch-attempt-$attempt"
    log_stage "fetching exact commit $PINNED_SOURCE_COMMIT over HTTP/1.1"
    if git -c http.version=HTTP/1.1 -C "$SOURCE_ROOT" \
      fetch --depth=1 --no-tags origin "$PINNED_SOURCE_COMMIT"; then
      return 0
    else
      status=$?
    fi
    printf 'git fetch attempt %s/3 failed with exit %s\n' "$attempt" "$status" >&2
  done
  return "$status"
}

checkout_source_commit() {
  local attempt
  local status=1
  for attempt in 1 2 3; do
    assert_exact_source_git_root || return 1
    CURRENT_STAGE="source-checkout-attempt-$attempt"
    log_stage "checking out exact commit $PINNED_SOURCE_COMMIT over HTTP/1.1"
    if git -c http.version=HTTP/1.1 -C "$SOURCE_ROOT" \
      checkout --detach --force "$PINNED_SOURCE_COMMIT"; then
      return 0
    else
      status=$?
    fi
    printf 'git checkout attempt %s/3 failed with exit %s\n' "$attempt" "$status" >&2
  done
  return "$status"
}

CURRENT_STAGE="prerequisites"
for required_command in git docker node npm; do
  require_command "$required_command"
done
if ! command -v cc >/dev/null 2>&1; then
  printf '%s\n' \
    'required command not found: cc (install Xcode Command Line Tools on macOS or build-essential on Linux)' >&2
  exit 127
fi
mkdir -p -- "$CACHE_ROOT"
if [[ -L "$CACHE_ROOT" || ! -d "$CACHE_ROOT" ]]; then
  printf 'cache root must be a real directory: %s\n' "$CACHE_ROOT" >&2
  exit 1
fi

CURRENT_STAGE="rename-helper-compile"
compile_rename_noreplace_helper

CURRENT_STAGE="build-lock-acquire"
if ! mkdir -- "$BUILD_LOCK_DIRECTORY"; then
  printf 'another ASR WebAssembly build holds lock: %s\n' "$BUILD_LOCK_DIRECTORY" >&2
  exit 1
fi
BUILD_LOCK_IDENTITY="$(ASR_BUILD_LOCK_DIRECTORY="$BUILD_LOCK_DIRECTORY" \
  node --input-type=module <<'NODE'
import fs from 'node:fs/promises';

const stats = await fs.lstat(process.env.ASR_BUILD_LOCK_DIRECTORY);
if (stats.isSymbolicLink() || !stats.isDirectory()) {
  throw new Error('build lock must be a real directory');
}
process.stdout.write(`${stats.dev}:${stats.ino}`);
NODE
)"
BUILD_LOCK_HELD=1

CURRENT_STAGE="lock-validation"
LOCK_FIELDS="$({
  ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
  ASR_LOCK_PATH="$LOCK_PATH" \
  ASR_CACHE_ROOT="$CACHE_ROOT" \
  node --input-type=module <<'NODE'
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const moduleUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'manifest.mjs'),
).href;
const { loadManifest } = await import(moduleUrl);
const manifest = await loadManifest({
  lockPath: process.env.ASR_LOCK_PATH,
  cacheRoot: process.env.ASR_CACHE_ROOT,
});
process.stdout.write(`${[
  manifest.runtime.version,
  manifest.model.id,
  manifest.runtime.sourceCommit,
  manifest.build.emscriptenImage,
].join('\t')}\n`);
NODE
})"
IFS=$'\t' read -r LOCK_RUNTIME_VERSION LOCK_MODEL_ID LOCK_SOURCE_COMMIT LOCK_EMSCRIPTEN_IMAGE \
  <<< "$LOCK_FIELDS"
if [[ "$LOCK_SOURCE_COMMIT" != "$PINNED_SOURCE_COMMIT" ]]; then
  printf 'lock source commit mismatch: expected %s, got %s\n' \
    "$PINNED_SOURCE_COMMIT" "$LOCK_SOURCE_COMMIT" >&2
  exit 1
fi
if [[ "$LOCK_EMSCRIPTEN_IMAGE" != "$PINNED_EMSCRIPTEN_IMAGE" ]]; then
  printf 'lock Emscripten image mismatch: expected %s, got %s\n' \
    "$PINNED_EMSCRIPTEN_IMAGE" "$LOCK_EMSCRIPTEN_IMAGE" >&2
  exit 1
fi

CURRENT_STAGE="source-prepare"
mkdir -p -- "$SOURCE_PARENT"
if [[ -L "$SOURCE_PARENT" || ! -d "$SOURCE_PARENT" ]]; then
  printf 'source parent must be a real directory: %s\n' "$SOURCE_PARENT" >&2
  exit 1
fi
if [[ ! -e "$SOURCE_ROOT" && ! -L "$SOURCE_ROOT" ]]; then
  clone_source
elif [[ -L "$SOURCE_ROOT" || ! -d "$SOURCE_ROOT" ]]; then
  printf 'source checkout must be a real directory: %s\n' "$SOURCE_ROOT" >&2
  exit 1
fi
if [[ -e "$SOURCE_ROOT/.git/index.lock" || -L "$SOURCE_ROOT/.git/index.lock" ]]; then
  printf 'source checkout has an existing Git index lock; refusing automatic removal: %s\n' \
    "$SOURCE_ROOT/.git/index.lock" >&2
  exit 1
fi
ensure_exact_source_checkout
SOURCE_ORIGIN="$(git -C "$SOURCE_ROOT" remote get-url origin)"
if [[ "$SOURCE_ORIGIN" != "$SOURCE_REPOSITORY" ]]; then
  printf 'source checkout origin mismatch: expected %s, got %s\n' \
    "$SOURCE_REPOSITORY" "$SOURCE_ORIGIN" >&2
  exit 1
fi

if git -C "$SOURCE_ROOT" rev-parse --verify HEAD >/dev/null 2>&1; then
  SOURCE_DIRTY="$(git -C "$SOURCE_ROOT" status --porcelain=v1 --untracked-files=all)"
  if [[ -n "$SOURCE_DIRTY" ]]; then
    log_stage "dirty pipeline-owned checkout detected; exact checkout will replace it"
  fi
fi

fetch_source_commit
checkout_source_commit
assert_exact_source_git_root
SOURCE_HEAD="$(git -C "$SOURCE_ROOT" rev-parse HEAD)"
if [[ "$SOURCE_HEAD" != "$PINNED_SOURCE_COMMIT" ]]; then
  printf 'source HEAD mismatch after checkout: expected %s, got %s\n' \
    "$PINNED_SOURCE_COMMIT" "$SOURCE_HEAD" >&2
  exit 1
fi
SOURCE_CLEANUP_REQUIRED=1
CURRENT_STAGE="source-clean"
assert_exact_source_git_root
git -c http.version=HTTP/1.1 -C "$SOURCE_ROOT" reset --hard "$PINNED_SOURCE_COMMIT"
assert_exact_source_git_root
git -C "$SOURCE_ROOT" clean -ffdx
SOURCE_HEAD="$(git -C "$SOURCE_ROOT" rev-parse HEAD)"
if [[ "$SOURCE_HEAD" != "$PINNED_SOURCE_COMMIT" ]]; then
  printf 'source HEAD mismatch: expected %s, got %s\n' \
    "$PINNED_SOURCE_COMMIT" "$SOURCE_HEAD" >&2
  exit 1
fi
if [[ -n "$(git -C "$SOURCE_ROOT" status --porcelain=v1 --untracked-files=all)" ]]; then
  printf 'source checkout remains dirty after cleanup: %s\n' "$SOURCE_ROOT" >&2
  exit 1
fi
if [[ -L "$SOURCE_ROOT/build-wasm-simd-asr.sh" || ! -x "$SOURCE_ROOT/build-wasm-simd-asr.sh" ]]; then
  printf 'official build script must be a regular executable: %s\n' \
    "$SOURCE_ROOT/build-wasm-simd-asr.sh" >&2
  exit 1
fi

CURRENT_STAGE="source-single-thread-patch"
node "$SCRIPT_DIRECTORY/apply-single-thread-patch.mjs" "$SOURCE_ROOT"

CURRENT_STAGE="model-download"
(
  cd -- "$FRONTEND_ROOT"
  node scripts/asr/download.mjs model
)

CURRENT_STAGE="model-assets"
ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
ASR_LOCK_PATH="$LOCK_PATH" \
ASR_CACHE_ROOT="$CACHE_ROOT" \
ASR_SOURCE_ROOT="$SOURCE_ROOT" \
ASR_RENAME_NOREPLACE_HELPER="$RENAME_NOREPLACE_HELPER" \
node --input-type=module <<'NODE'
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const expectedNames = ['decoder.onnx', 'encoder.onnx', 'joiner.onnx', 'tokens.txt'];
const noFollow = constants.O_NOFOLLOW ?? 0;
const readFlags = constants.O_RDONLY | noFollow;
const writeFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow;
const buffer = Buffer.allocUnsafe(1024 * 1024);
const moduleUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'manifest.mjs'),
).href;
const { loadManifest } = await import(moduleUrl);
const verifierUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'verify-wasm-build.mjs'),
).href;
const { createRenameNoReplace } = await import(verifierUrl);
const renameNoReplace = await createRenameNoReplace(process.env.ASR_RENAME_NOREPLACE_HELPER);
const manifest = await loadManifest({
  lockPath: process.env.ASR_LOCK_PATH,
  cacheRoot: process.env.ASR_CACHE_ROOT,
});
const actualNames = manifest.model.files.map(({ name }) => name).sort();
if (
  actualNames.length !== expectedNames.length
  || actualNames.some((name, index) => name !== expectedNames[index])
) {
  throw new Error(`model manifest must contain exactly: ${expectedNames.join(', ')}`);
}

const assetsDirectory = path.join(process.env.ASR_SOURCE_ROOT, 'wasm', 'asr', 'assets');
await fs.mkdir(assetsDirectory, { recursive: true });

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

async function writeAll(handle, bytes, position) {
  let offset = 0;
  while (offset < bytes.length) {
    const { bytesWritten } = await handle.write(
      bytes,
      offset,
      bytes.length - offset,
      position + offset,
    );
    if (bytesWritten <= 0) throw new Error('short write while copying model asset');
    offset += bytesWritten;
  }
}

async function openRegular(filePath, flags, label) {
  const pathStats = await fs.lstat(filePath);
  if (pathStats.isSymbolicLink() || !pathStats.isFile()) {
    throw new Error(`${label} must be a regular non-symlink file`);
  }
  const handle = await fs.open(filePath, flags);
  try {
    const handleStats = await handle.stat();
    if (!handleStats.isFile() || !sameIdentity(pathStats, handleStats)) {
      throw new Error(`${label} changed while opening`);
    }
    return { handle, identity: handleStats };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

async function verifyFile(filePath, artifact, label) {
  const { handle, identity } = await openRegular(filePath, readFlags, label);
  try {
    const hash = createHash('sha256');
    let position = 0;
    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      position += bytesRead;
    }
    const [finalHandleStats, finalPathStats] = await Promise.all([
      handle.stat(),
      fs.lstat(filePath),
    ]);
    if (
      finalPathStats.isSymbolicLink()
      || !finalPathStats.isFile()
      || !sameIdentity(identity, finalHandleStats)
      || !sameIdentity(finalPathStats, finalHandleStats)
    ) {
      throw new Error(`${label} changed while hashing`);
    }
    const digest = hash.digest('hex');
    if (position !== artifact.sizeBytes || digest !== artifact.sha256) {
      throw new Error(
        `${label} integrity mismatch: expected ${artifact.sizeBytes}/${artifact.sha256}, got ${position}/${digest}`,
      );
    }
  } finally {
    await handle.close();
  }
}

for (const artifact of manifest.model.files) {
  await verifyFile(artifact.targetPath, artifact, `cached model ${artifact.name}`);
  const destination = path.join(assetsDirectory, artifact.name);
  const relative = path.relative(assetsDirectory, destination);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`model destination escapes assets directory: ${artifact.name}`);
  }
  const temporary = path.join(assetsDirectory, `.${artifact.name}.tmp-${randomUUID()}`);
  let sourceHandle;
  let destinationHandle;
  try {
    ({ handle: sourceHandle } = await openRegular(
      artifact.targetPath,
      readFlags,
      `cached model ${artifact.name}`,
    ));
    destinationHandle = await fs.open(temporary, writeFlags, 0o644);
    let position = 0;
    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      await writeAll(destinationHandle, buffer.subarray(0, bytesRead), position);
      position += bytesRead;
    }
    await destinationHandle.sync();
    await destinationHandle.close();
    destinationHandle = undefined;
    await sourceHandle.close();
    sourceHandle = undefined;
    await renameNoReplace(temporary, destination);
  } catch (error) {
    if (destinationHandle) await destinationHandle.close();
    if (sourceHandle) await sourceHandle.close();
    await fs.rm(temporary, { force: true });
    throw error;
  }
  await verifyFile(destination, artifact, `copied model ${artifact.name}`);
}
NODE

CURRENT_STAGE="docker-build"
log_stage "running official SIMD build with source-only /src mount"
docker info >/dev/null
docker run --rm \
  --user "$(id -u):$(id -g)" \
  --volume "$SOURCE_ROOT:/src" \
  --workdir /src \
  "$PINNED_EMSCRIPTEN_IMAGE" \
  ./build-wasm-simd-asr.sh

CURRENT_STAGE="runtime-publish"
OUTPUT_PARENT="$FRONTEND_ROOT/public/asr/$LOCK_RUNTIME_VERSION/$LOCK_MODEL_ID"
OUTPUT_DIRECTORY="$OUTPUT_PARENT/simd"
PUBLISH_TRANSACTION_ID="$(node --input-type=module -e \
  "import { randomUUID } from 'node:crypto'; process.stdout.write(randomUUID())")"
PUBLISH_STAGING_DIRECTORY="$OUTPUT_PARENT/.simd-staging-$PUBLISH_TRANSACTION_ID"
PUBLISH_FINAL_DIRECTORY="$OUTPUT_DIRECTORY"
PUBLISH_BACKUP_DIRECTORY="$OUTPUT_PARENT/.simd-backup-$PUBLISH_TRANSACTION_ID"
PUBLISH_COMMIT_MARKER="$OUTPUT_PARENT/.simd-commit-$PUBLISH_TRANSACTION_ID.json"

CURRENT_STAGE="runtime-staging-create"
PUBLISH_STAGING_IDENTITY="$(ASR_FRONTEND_ROOT="$FRONTEND_ROOT" \
  ASR_RUNTIME_VERSION="$LOCK_RUNTIME_VERSION" \
  ASR_MODEL_ID="$LOCK_MODEL_ID" \
  ASR_STAGING_OUTPUT="$PUBLISH_STAGING_DIRECTORY" \
  ASR_FINAL_OUTPUT="$PUBLISH_FINAL_DIRECTORY" \
  ASR_BACKUP_OUTPUT="$PUBLISH_BACKUP_DIRECTORY" \
  node --input-type=module <<'NODE'
import fs from 'node:fs/promises';
import path from 'node:path';

async function ensureRealDirectoryChain(root, segments) {
  let current = root;
  for (const segment of segments) {
    current = path.join(current, segment);
    try {
      await fs.mkdir(current, { mode: 0o755 });
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
    const stats = await fs.lstat(current);
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(`output path component must be a real directory: ${current}`);
    }
  }
  return fs.realpath(current);
}

const outputParent = await ensureRealDirectoryChain(
  process.env.ASR_FRONTEND_ROOT,
  ['public', 'asr', process.env.ASR_RUNTIME_VERSION, process.env.ASR_MODEL_ID],
);
const stagingOutput = path.resolve(process.env.ASR_STAGING_OUTPUT);
const finalOutput = path.resolve(process.env.ASR_FINAL_OUTPUT);
const backupOutput = path.resolve(process.env.ASR_BACKUP_OUTPUT);
if (
  path.dirname(stagingOutput) !== outputParent
  || path.dirname(finalOutput) !== outputParent
  || path.dirname(backupOutput) !== outputParent
  || !path.basename(stagingOutput).startsWith('.simd-staging-')
  || path.basename(finalOutput) !== 'simd'
  || !path.basename(backupOutput).startsWith('.simd-backup-')
  || new Set([stagingOutput, finalOutput, backupOutput]).size !== 3
) {
  throw new Error('invalid runtime publication transaction paths');
}

// mkdir is an exclusive filesystem operation: an existing path fails with EEXIST.
await fs.mkdir(stagingOutput, { mode: 0o755 });
const stagingStats = await fs.lstat(stagingOutput);
if (stagingStats.isSymbolicLink() || !stagingStats.isDirectory()) {
  throw new Error('new staging output must be a real directory');
}
process.stdout.write(`${stagingStats.dev}:${stagingStats.ino}`);
NODE
)"
PUBLISH_CLEANUP_REQUIRED=1

CURRENT_STAGE="runtime-staging-build"
ASR_FRONTEND_ROOT="$FRONTEND_ROOT" \
ASR_SOURCE_ROOT="$SOURCE_ROOT" \
ASR_RUNTIME_VERSION="$LOCK_RUNTIME_VERSION" \
ASR_MODEL_ID="$LOCK_MODEL_ID" \
ASR_STAGING_OUTPUT="$PUBLISH_STAGING_DIRECTORY" \
ASR_FINAL_OUTPUT="$PUBLISH_FINAL_DIRECTORY" \
ASR_BACKUP_OUTPUT="$PUBLISH_BACKUP_DIRECTORY" \
ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
ASR_RENAME_NOREPLACE_HELPER="$RENAME_NOREPLACE_HELPER" \
ASR_EXPECTED_STAGING_IDENTITY="$PUBLISH_STAGING_IDENTITY" \
node --input-type=module <<'NODE'
import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const verifierUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'verify-wasm-build.mjs'),
).href;
const { createRenameNoReplace } = await import(verifierUrl);
const renameNoReplace = await createRenameNoReplace(process.env.ASR_RENAME_NOREPLACE_HELPER);

const runtimeFiles = [
  'sherpa-onnx-asr.js',
  'sherpa-onnx-wasm-main-asr.data',
  'sherpa-onnx-wasm-main-asr.js',
  'sherpa-onnx-wasm-main-asr.wasm',
];
const sourceRoot = await fs.realpath(process.env.ASR_SOURCE_ROOT);
const officialOutput = path.join(
  sourceRoot,
  'build-wasm-simd-asr',
  'install',
  'bin',
  'wasm',
  'asr',
);
const canonicalOfficialOutput = await fs.realpath(officialOutput);
const sourceRelative = path.relative(sourceRoot, canonicalOfficialOutput);
if (sourceRelative.startsWith('..') || path.isAbsolute(sourceRelative)) {
  throw new Error(`official output escapes pinned source: ${canonicalOfficialOutput}`);
}

const stagingOutput = path.resolve(process.env.ASR_STAGING_OUTPUT);
const finalOutput = path.resolve(process.env.ASR_FINAL_OUTPUT);
const backupOutput = path.resolve(process.env.ASR_BACKUP_OUTPUT);
const outputParent = await fs.realpath(path.dirname(stagingOutput));
if (
  path.dirname(stagingOutput) !== outputParent
  || path.dirname(finalOutput) !== outputParent
  || path.dirname(backupOutput) !== outputParent
  || !path.basename(stagingOutput).startsWith('.simd-staging-')
  || path.basename(finalOutput) !== 'simd'
  || !path.basename(backupOutput).startsWith('.simd-backup-')
  || new Set([stagingOutput, finalOutput, backupOutput]).size !== 3
) {
  throw new Error('invalid runtime publication transaction paths');
}
const stagingStats = await fs.lstat(stagingOutput);
if (
  stagingStats.isSymbolicLink()
  || !stagingStats.isDirectory()
  || `${stagingStats.dev}:${stagingStats.ino}` !== process.env.ASR_EXPECTED_STAGING_IDENTITY
) {
  throw new Error('staging output identity changed before runtime build');
}
const noFollow = constants.O_NOFOLLOW ?? 0;
const readFlags = constants.O_RDONLY | noFollow;
const writeFlags = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow;
const buffer = Buffer.allocUnsafe(1024 * 1024);

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

async function copyRegularAndHash(name) {
  const sourcePath = path.join(canonicalOfficialOutput, name);
  const destinationPath = path.join(stagingOutput, name);
  const pathStats = await fs.lstat(sourcePath);
  if (pathStats.isSymbolicLink() || !pathStats.isFile()) {
    throw new Error(`official runtime must be a regular non-symlink file: ${name}`);
  }
  const sourceHandle = await fs.open(sourcePath, readFlags);
  let destinationHandle;
  try {
    const openedStats = await sourceHandle.stat();
    if (!openedStats.isFile() || !sameIdentity(pathStats, openedStats)) {
      throw new Error(`official runtime changed while opening: ${name}`);
    }
    destinationHandle = await fs.open(destinationPath, writeFlags, 0o644);
    const hash = createHash('sha256');
    let position = 0;
    while (true) {
      const { bytesRead } = await sourceHandle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      hash.update(buffer.subarray(0, bytesRead));
      let offset = 0;
      while (offset < bytesRead) {
        const { bytesWritten } = await destinationHandle.write(
          buffer,
          offset,
          bytesRead - offset,
          position + offset,
        );
        if (bytesWritten <= 0) throw new Error(`short write while staging runtime: ${name}`);
        offset += bytesWritten;
      }
      position += bytesRead;
    }
    await destinationHandle.sync();
    const [finalSourceStats, finalPathStats] = await Promise.all([
      sourceHandle.stat(),
      fs.lstat(sourcePath),
    ]);
    if (
      finalPathStats.isSymbolicLink()
      || !finalPathStats.isFile()
      || !sameIdentity(openedStats, finalSourceStats)
      || !sameIdentity(finalPathStats, finalSourceStats)
      || finalSourceStats.size !== position
    ) {
      throw new Error(`official runtime changed while copying: ${name}`);
    }
    return { name, sizeBytes: position, sha256: hash.digest('hex') };
  } finally {
    if (destinationHandle) await destinationHandle.close();
    await sourceHandle.close();
  }
}

async function syncDirectory(directory) {
  const handle = await fs.open(directory, constants.O_RDONLY);
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

const files = [];
for (const name of runtimeFiles) files.push(await copyRegularAndHash(name));
const runtimeManifest = {
  schemaVersion: 1,
  runtimeVersion: process.env.ASR_RUNTIME_VERSION,
  modelVersion: process.env.ASR_MODEL_ID,
  variant: 'simd',
  files,
};
const manifestTemporary = path.join(
  stagingOutput,
  `.runtime-manifest.json.tmp-${randomUUID()}`,
);
const manifestHandle = await fs.open(manifestTemporary, writeFlags, 0o644);
try {
  await manifestHandle.writeFile(`${JSON.stringify(runtimeManifest, null, 2)}\n`, 'utf8');
  await manifestHandle.sync();
} finally {
  await manifestHandle.close();
}
await renameNoReplace(manifestTemporary, path.join(stagingOutput, 'runtime-manifest.json'));
await syncDirectory(stagingOutput);
process.stdout.write(`${JSON.stringify(runtimeManifest)}\n`);
NODE

PUBLISH_BACKUP_IDENTITY="$(ASR_STAGING_DIRECTORY="$PUBLISH_STAGING_DIRECTORY" \
  ASR_EXPECTED_STAGING_IDENTITY="$PUBLISH_STAGING_IDENTITY" \
  ASR_FINAL_DIRECTORY="$PUBLISH_FINAL_DIRECTORY" \
  node --input-type=module <<'NODE'
import fs from 'node:fs/promises';
const stagingStats = await fs.lstat(process.env.ASR_STAGING_DIRECTORY);
if (
  stagingStats.isSymbolicLink()
  || !stagingStats.isDirectory()
  || `${stagingStats.dev}:${stagingStats.ino}` !== process.env.ASR_EXPECTED_STAGING_IDENTITY
) {
  throw new Error('staging output identity changed before publication');
}
let finalIdentity = '';
try {
  const finalStats = await fs.lstat(process.env.ASR_FINAL_DIRECTORY);
  if (finalStats.isSymbolicLink() || !finalStats.isDirectory()) {
    throw new Error('existing final output must be a real directory');
  }
  finalIdentity = `${finalStats.dev}:${finalStats.ino}`;
} catch (error) {
  if (error?.code !== 'ENOENT') throw error;
}
process.stdout.write(finalIdentity);
NODE
)"

CURRENT_STAGE="runtime-transaction"
run_runtime_transaction() {
  ASR_SCRIPT_DIRECTORY="$SCRIPT_DIRECTORY" \
  ASR_STAGING_OUTPUT="$PUBLISH_STAGING_DIRECTORY" \
  ASR_FINAL_OUTPUT="$PUBLISH_FINAL_DIRECTORY" \
  ASR_BACKUP_OUTPUT="$PUBLISH_BACKUP_DIRECTORY" \
  ASR_EXPECTED_STAGING_IDENTITY="$PUBLISH_STAGING_IDENTITY" \
  ASR_EXPECTED_FINAL_IDENTITY="$PUBLISH_BACKUP_IDENTITY" \
  ASR_COMMIT_MARKER="$PUBLISH_COMMIT_MARKER" \
  ASR_RENAME_NOREPLACE_HELPER="$RENAME_NOREPLACE_HELPER" \
  node --input-type=module <<'NODE'
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const verifierUrl = pathToFileURL(
  path.join(process.env.ASR_SCRIPT_DIRECTORY, 'verify-wasm-build.mjs'),
).href;
const { createRenameNoReplace, publishVerifiedWasmBuild } = await import(verifierUrl);
const renameNoReplace = await createRenameNoReplace(process.env.ASR_RENAME_NOREPLACE_HELPER);
try {
  const result = await publishVerifiedWasmBuild({
    stagingDir: process.env.ASR_STAGING_OUTPUT,
    finalDir: process.env.ASR_FINAL_OUTPUT,
    backupDir: process.env.ASR_BACKUP_OUTPUT,
    expectedStagingIdentity: process.env.ASR_EXPECTED_STAGING_IDENTITY,
    expectedFinalIdentity: process.env.ASR_EXPECTED_FINAL_IDENTITY,
    commitMarkerPath: process.env.ASR_COMMIT_MARKER,
    renameNoReplace,
  });
  process.stdout.write(
    `published verified SIMD runtime (${result.finalVerification.files.length} files)\n`,
  );
} catch (error) {
  process.stderr.write(`${error?.stack ?? error}\n`);
  process.exitCode = error?.committed === true ? 75 : 1;
}
NODE
}
if run_runtime_transaction; then
  PUBLISH_CLEANUP_REQUIRED=0
else
  transaction_status=$?
  if [[ "$transaction_status" -eq 75 ]]; then
    # The final verifier passed. Retain final + identity-bound backup/marker for retry.
    PUBLISH_CLEANUP_REQUIRED=0
  fi
  printf 'ASR_WASM_BUILD_FAILED stage=%s exit=%s\n' \
    "$CURRENT_STAGE" "$transaction_status" >&2
  exit "$transaction_status"
fi

CURRENT_STAGE="source-final-clean"
cleanup_source_checkout

CURRENT_STAGE="complete"
log_stage "published verified SIMD runtime to $OUTPUT_DIRECTORY"
