// Builds small, real Package folders, release zips and SHA256SUMS for the tests.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function scratch(prefix = "cloudless-package-ci-") {
  return mkdtempSync(join(tmpdir(), prefix));
}

export function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Writes dist/<identity>/ as a native build would: one Backend, one target in the manifest. */
export function writePackageDir({ dist, identity = "team.cloudless.example", version = "1.2.3", target, marker = "desktop", mode = 0o755 }) {
  const packageDir = join(dist, identity);
  mkdirSync(join(packageDir, "backend"), { recursive: true });
  mkdirSync(join(packageDir, "ui"), { recursive: true });
  const backendPath = `backend/example-${target}`;
  writeFileSync(join(packageDir, backendPath), `#!/bin/sh\necho ${marker}\n`);
  chmodSync(join(packageDir, backendPath), mode);
  writeFileSync(join(packageDir, "ui", "index.js"), "export {};\n");
  writeFileSync(join(packageDir, "marker.txt"), `${marker}\n`);
  const backend = join(packageDir, backendPath);
  const manifest = {
    schemaVersion: 1,
    identity,
    version,
    backends: [{ target, path: backendPath, size: readFileSync(backend).length, sha256: sha256(backend) }],
  };
  writeFileSync(join(packageDir, "cloudless.package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  return { packageDir, manifest, backend };
}

export function zipDir({ cwd, name, out }) {
  const result = spawnSync("zip", ["-q", "-r", "-X", "-y", out, name], { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`zip failed: ${result.stderr}`);
}

/**
 * Writes <root>/download/v<version>/ with zips for the given builds, an optional setup script and
 * SHA256SUMS. Returns the base URL the install script takes.
 */
export function writeRelease({ root, identity = "team.cloudless.example", version = "1.2.3", builds, setup }) {
  const assets = join(root, "download", `v${version}`);
  mkdirSync(assets, { recursive: true });
  for (const build of builds) {
    const dist = scratch("fixture-dist-");
    writePackageDir({ dist, identity, version, target: build.target, marker: build.marker ?? build.suffix ?? "desktop" });
    zipDir({ cwd: dist, name: identity, out: join(assets, `${identity}-${version}-${build.target}${build.suffix ?? ""}.zip`) });
  }
  if (setup) {
    writeFileSync(join(assets, setup), "#!/usr/bin/env bash\necho setup\n", { mode: 0o644 });
  }
  const names = spawnSync("ls", [assets], { encoding: "utf8" }).stdout.trim().split("\n");
  const sums = names.map((name) => `${sha256(join(assets, name))}  ${name}`).join("\n");
  writeFileSync(join(assets, "SHA256SUMS"), `${sums}\n`);
  return { baseUrl: `file://${root}`, assets };
}
