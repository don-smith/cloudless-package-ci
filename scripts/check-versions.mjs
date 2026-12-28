#!/usr/bin/env node
// Decides what a Package workflow run does, and refuses inconsistent versions.
//
//   node check-versions.mjs --root <package repo> --event <event name> --ref <git ref>
//
// The Package version lives in cloudless.package.json; package.json must carry the same value.
// A pushed tag must be exactly v<version>. Prints the decision as JSON and, when GITHUB_OUTPUT is
// set, writes it there as step outputs.

import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export class VersionError extends Error {}

/**
 * The run decision for a Package repository.
 *
 * - `full`: run every test, build and zip check on every runner.
 * - `release`: publish a GitHub Release. Only a pushed tag that matches the version releases;
 *   a manual run on a tag ref builds fully but never publishes.
 */
export function decide({ manifest, packageJson, event, ref }) {
  const identity = manifest?.identity;
  const version = manifest?.version;
  if (typeof identity !== "string" || identity === "") {
    throw new VersionError("cloudless.package.json has no identity");
  }
  if (typeof version !== "string" || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new VersionError(`cloudless.package.json version ${JSON.stringify(version)} is not x.y.z`);
  }
  if (packageJson?.version !== version) {
    throw new VersionError(
      `package.json version ${JSON.stringify(packageJson?.version)} does not match cloudless.package.json version "${version}"`,
    );
  }

  const tag = typeof ref === "string" && ref.startsWith("refs/tags/") ? ref.slice("refs/tags/".length) : undefined;
  if (tag !== undefined && tag !== `v${version}`) {
    throw new VersionError(`tag "${tag}" does not match the Package version; expected "v${version}"`);
  }

  const release = tag !== undefined && event === "push";
  const full = release || event === "workflow_dispatch";
  const headless = typeof packageJson?.scripts?.["build:headless"] === "string";
  return { identity, version, headless, full, release };
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new VersionError(`cannot read ${path}: ${error.message}`);
  }
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    const value = argv[i + 1];
    if (!["--root", "--event", "--ref"].includes(key) || value === undefined) {
      throw new VersionError(`usage: check-versions.mjs --root <dir> --event <name> --ref <ref>; got ${JSON.stringify(argv)}`);
    }
    args[key.slice(2)] = value;
  }
  if (!args.root || !args.event) throw new VersionError("--root and --event are required");
  return args;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { root, event, ref = "" } = parseArgs(process.argv.slice(2));
    const decision = decide({
      manifest: readJson(join(root, "cloudless.package.json")),
      packageJson: readJson(join(root, "package.json")),
      event,
      ref,
    });
    process.stdout.write(`${JSON.stringify(decision)}\n`);
    if (process.env.GITHUB_OUTPUT) {
      const lines = Object.entries(decision).map(([key, value]) => `${key}=${value}`);
      appendFileSync(process.env.GITHUB_OUTPUT, `${lines.join("\n")}\n`);
    }
  } catch (error) {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = error instanceof VersionError ? 2 : 1;
  }
}
