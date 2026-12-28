import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { decide, VersionError } from "../scripts/check-versions.mjs";
import { scratch } from "./fixtures.mjs";

const script = fileURLToPath(new URL("../scripts/check-versions.mjs", import.meta.url));
const manifest = { identity: "team.cloudless.example", version: "1.2.3" };
const packageJson = { version: "1.2.3", scripts: { build: "x" } };

test("a push to main runs the quick checks and publishes nothing", () => {
  assert.deepEqual(decide({ manifest, packageJson, event: "push", ref: "refs/heads/main" }), {
    identity: "team.cloudless.example",
    version: "1.2.3",
    headless: false,
    full: false,
    release: false,
  });
});

test("a pull request runs the quick checks", () => {
  const decision = decide({ manifest, packageJson, event: "pull_request", ref: "refs/pull/4/merge" });
  assert.equal(decision.full, false);
  assert.equal(decision.release, false);
});

test("a manual run builds everything and publishes nothing, even on a tag ref", () => {
  for (const ref of ["refs/heads/main", "refs/tags/v1.2.3"]) {
    const decision = decide({ manifest, packageJson, event: "workflow_dispatch", ref });
    assert.equal(decision.full, true);
    assert.equal(decision.release, false);
  }
});

test("a pushed tag that matches the version releases", () => {
  const decision = decide({ manifest, packageJson, event: "push", ref: "refs/tags/v1.2.3" });
  assert.equal(decision.full, true);
  assert.equal(decision.release, true);
});

test("a tag that does not match the version is refused", () => {
  for (const tag of ["v1.2.4", "1.2.3", "v1.2.3-rc1"]) {
    assert.throws(() => decide({ manifest, packageJson, event: "push", ref: `refs/tags/${tag}` }), VersionError);
  }
});

test("package.json must carry the manifest version", () => {
  assert.throws(
    () => decide({ manifest, packageJson: { version: "0.1.0" }, event: "push", ref: "refs/heads/main" }),
    /package.json version "0.1.0" does not match cloudless.package.json version "1.2.3"/,
  );
});

test("the manifest version must be x.y.z and the identity present", () => {
  assert.throws(() => decide({ manifest: { identity: "a", version: "1.2" }, packageJson: { version: "1.2" }, event: "push" }), VersionError);
  assert.throws(() => decide({ manifest: { version: "1.2.3" }, packageJson, event: "push" }), VersionError);
});

test("headless is true only when package.json has build:headless", () => {
  const withHeadless = { version: "1.2.3", scripts: { "build:headless": "y" } };
  assert.equal(decide({ manifest, packageJson: withHeadless, event: "push", ref: "" }).headless, true);
  assert.equal(decide({ manifest, packageJson, event: "push", ref: "" }).headless, false);
});

test("the command line writes GitHub step outputs and exits 2 on a mismatch", () => {
  const root = scratch();
  writeFileSync(join(root, "cloudless.package.json"), JSON.stringify(manifest));
  writeFileSync(join(root, "package.json"), JSON.stringify(packageJson));
  const output = join(root, "github-output");
  writeFileSync(output, "");
  const ok = spawnSync(process.execPath, [script, "--root", root, "--event", "push", "--ref", "refs/tags/v1.2.3"], {
    encoding: "utf8",
    env: { ...process.env, GITHUB_OUTPUT: output },
  });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(readFileSync(output, "utf8"), /^identity=team\.cloudless\.example\nversion=1\.2\.3\nheadless=false\nfull=true\nrelease=true\n$/);

  const bad = spawnSync(process.execPath, [script, "--root", root, "--event", "push", "--ref", "refs/tags/v9.9.9"], {
    encoding: "utf8",
  });
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /expected "v1\.2\.3"/);
});
