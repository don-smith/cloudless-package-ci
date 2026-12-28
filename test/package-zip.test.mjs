import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { checkUnzipped, packageZip, PackageZipError } from "../scripts/package-zip.mjs";
import { scratch, writePackageDir } from "./fixtures.mjs";

const target = "x86_64-unknown-linux-gnu";
const args = { identity: "team.cloudless.example", version: "1.2.3", target };

test("zips the Package folder under its release name and keeps the Backend executable", () => {
  const dist = scratch();
  writePackageDir({ dist, target });
  const out = scratch();
  const zip = packageZip({ ...args, dist, out });
  assert.equal(zip, join(out, "team.cloudless.example-1.2.3-x86_64-unknown-linux-gnu.zip"));

  const unzipped = scratch();
  assert.equal(spawnSync("unzip", ["-q", zip, "-d", unzipped]).status, 0);
  const backend = checkUnzipped({ ...args, root: unzipped });
  assert.notEqual(statSync(backend).mode & 0o111, 0);
});

test("the suffix names the headless asset", () => {
  const dist = scratch();
  writePackageDir({ dist, target });
  const zip = packageZip({ ...args, dist, out: scratch(), suffix: "-headless" });
  assert.match(zip, /team\.cloudless\.example-1\.2\.3-x86_64-unknown-linux-gnu-headless\.zip$/);
});

test("refuses a manifest that names another target", () => {
  const dist = scratch();
  writePackageDir({ dist, target: "aarch64-apple-darwin" });
  assert.throws(() => packageZip({ ...args, dist, out: scratch() }), /must name only x86_64-unknown-linux-gnu/);
});

test("refuses a manifest that names two targets", () => {
  const dist = scratch();
  const { packageDir, manifest } = writePackageDir({ dist, target });
  manifest.backends.push({ ...manifest.backends[0], target: "aarch64-apple-darwin" });
  writeFileSync(join(packageDir, "cloudless.package.json"), JSON.stringify(manifest));
  assert.throws(() => packageZip({ ...args, dist, out: scratch() }), PackageZipError);
});

test("refuses a Backend whose bytes do not match the manifest", () => {
  const dist = scratch();
  const { backend } = writePackageDir({ dist, target });
  const bytes = readFileSync(backend, "utf8");
  writeFileSync(backend, bytes.replace("desktop", "dEsktop"));
  assert.throws(() => packageZip({ ...args, dist, out: scratch() }), /SHA-256/);
  writeFileSync(backend, `${bytes}#\n`);
  assert.throws(() => packageZip({ ...args, dist, out: scratch() }), /size/);
});

test("refuses a Backend that is not executable", () => {
  const dist = scratch();
  const { backend } = writePackageDir({ dist, target });
  chmodSync(backend, 0o644);
  assert.throws(() => packageZip({ ...args, dist, out: scratch() }), /not executable/);
});

test("refuses the wrong version or identity in the manifest", () => {
  const dist = scratch();
  writePackageDir({ dist, target, version: "1.2.4" });
  assert.throws(() => packageZip({ ...args, dist, out: scratch() }), /expected team\.cloudless\.example 1\.2\.3/);
});

test("an unzipped release must hold exactly one Package folder", () => {
  const root = scratch();
  writePackageDir({ dist: root, target });
  mkdirSync(join(root, "extra"));
  assert.throws(() => checkUnzipped({ ...args, root }), /exactly one folder/);
});

test("--require-no-gtk refuses a Backend that links GTK", () => {
  const stubs = scratch();
  const ldd = join(stubs, "ldd");
  const env = { ...process.env, PATH: `${stubs}:${process.env.PATH}` };

  writeFileSync(ldd, "#!/bin/sh\necho '\tlibgtk-3.so.0 => /usr/lib/libgtk-3.so.0'\n", { mode: 0o755 });
  const dist = scratch();
  writePackageDir({ dist, target });
  assert.throws(() => packageZip({ ...args, dist, out: scratch(), requireNoGtk: true, env }), /links GTK/);

  writeFileSync(ldd, "#!/bin/sh\necho '\tlibc.so.6 => /usr/lib/libc.so.6'\n", { mode: 0o755 });
  packageZip({ ...args, dist, out: scratch(), requireNoGtk: true, env });
});
