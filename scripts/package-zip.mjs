#!/usr/bin/env node
// Zips a built Package Directory as a release asset, then unzips the asset and checks it.
//
//   node package-zip.mjs --dist <dir> --identity <id> --version <x.y.z> --target <triple>
//                        --out <dir> [--suffix -headless] [--require-no-gtk]
//
// Writes <out>/<identity>-<version>-<target><suffix>.zip and prints its path. The check reads the
// zip back, not the build folder, so it proves what a Person will unzip: one <identity>/ folder,
// a manifest naming only this target, and an executable Backend whose size and SHA-256 match the
// manifest. --require-no-gtk also refuses a Backend that links GTK (Linux headless builds).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export class PackageZipError extends Error {}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", shell: false, ...options });
  if (result.error) throw new PackageZipError(`${command} could not run: ${result.error.message}`);
  if (result.status !== 0) {
    throw new PackageZipError(`${command} ${args.join(" ")} failed with status ${result.status}: ${result.stderr.trim()}`);
  }
  return result.stdout;
}

/** Checks an unzipped release folder; returns the Backend's absolute path. */
export function checkUnzipped({ root, identity, version, target, requireNoGtk = false, env = process.env }) {
  const entries = readdirSync(root);
  if (entries.length !== 1 || entries[0] !== identity) {
    throw new PackageZipError(`zip must hold exactly one folder "${identity}"; found ${JSON.stringify(entries)}`);
  }
  const packageDir = join(root, identity);
  const manifest = JSON.parse(readFileSync(join(packageDir, "cloudless.package.json"), "utf8"));
  if (manifest.identity !== identity || manifest.version !== version) {
    throw new PackageZipError(
      `manifest says ${manifest.identity} ${manifest.version}; expected ${identity} ${version}`,
    );
  }
  const backends = manifest.backends ?? [];
  if (backends.length !== 1 || backends[0].target !== target) {
    throw new PackageZipError(
      `manifest must name only ${target}; names ${JSON.stringify(backends.map((backend) => backend.target))}`,
    );
  }
  const backend = backends[0];
  const backendPath = join(packageDir, backend.path);
  const stat = statSync(backendPath);
  if (stat.size !== backend.size) {
    throw new PackageZipError(`Backend size ${stat.size} does not match manifest size ${backend.size}`);
  }
  const digest = createHash("sha256").update(readFileSync(backendPath)).digest("hex");
  if (digest !== backend.sha256) {
    throw new PackageZipError(`Backend SHA-256 ${digest} does not match manifest ${backend.sha256}`);
  }
  if ((stat.mode & 0o111) === 0) {
    throw new PackageZipError(`Backend ${backend.path} is not executable after unzip`);
  }
  if (requireNoGtk) {
    const linked = run("ldd", [backendPath], { env });
    if (/libgtk/.test(linked)) throw new PackageZipError("headless Backend links GTK");
  }
  return backendPath;
}

/** Zips <dist>/<identity> and checks the result; returns the zip's path. */
export function packageZip({ dist, identity, version, target, out, suffix = "", requireNoGtk = false, env = process.env }) {
  mkdirSync(out, { recursive: true });
  const zipPath = resolve(out, `${identity}-${version}-${target}${suffix}.zip`);
  rmSync(zipPath, { force: true });
  // -X leaves out extra attributes (owner IDs, timestamps beyond the standard); -y keeps any
  // symbolic link as a link rather than copying its target. Unix permissions are kept.
  run("zip", ["-q", "-r", "-X", "-y", zipPath, identity], { cwd: dist, env });
  const scratch = mkdtempSync(join(tmpdir(), "package-zip-"));
  try {
    run("unzip", ["-q", zipPath, "-d", scratch], { env });
    checkUnzipped({ root: scratch, identity, version, target, requireNoGtk, env });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
  return zipPath;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--require-no-gtk") {
      args.requireNoGtk = true;
      continue;
    }
    const value = argv[i + 1];
    if (!["--dist", "--identity", "--version", "--target", "--out", "--suffix"].includes(key) || value === undefined) {
      throw new PackageZipError(`unexpected argument ${JSON.stringify(key)}`);
    }
    args[key.slice(2)] = value;
    i += 1;
  }
  for (const required of ["dist", "identity", "version", "target", "out"]) {
    if (!args[required]) throw new PackageZipError(`--${required} is required`);
  }
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.stdout.write(`${packageZip(parseArgs(process.argv.slice(2)))}\n`);
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = error instanceof PackageZipError ? 2 : 1;
  }
}
