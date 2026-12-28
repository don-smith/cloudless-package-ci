import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { scratch, writeRelease } from "./fixtures.mjs";

const script = fileURLToPath(new URL("../install-package.sh", import.meta.url));
const identity = "team.cloudless.example";
const linux = "x86_64-unknown-linux-gnu";
const mac = "aarch64-apple-darwin";

function install(args, { baseUrl, os = "Linux", arch = "x86_64", home = scratch(), tty } = {}) {
  const env = {
    PATH: process.env.PATH,
    HOME: home,
    CLOUDLESS_INSTALL_UNAME_S: os,
    CLOUDLESS_INSTALL_UNAME_M: arch,
    CLOUDLESS_INSTALL_TTY: tty ?? join(home, "no-such-tty"),
  };
  if (baseUrl) env.CLOUDLESS_INSTALL_BASE_URL = baseUrl;
  return spawnSync("sh", [script, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
}

function release(extra = {}) {
  return writeRelease({
    root: scratch(),
    builds: [{ target: linux }, { target: mac, marker: "mac" }, { target: linux, suffix: "-headless", marker: "headless" }],
    setup: "example-setup",
    ...extra,
  });
}

const marker = (dir) => readFileSync(join(dir, identity, "marker.txt"), "utf8").trim();

test("installs the desktop build for Linux with an executable Backend and no setup script", () => {
  const { baseUrl } = release();
  const dir = scratch();
  const result = install(["cloudless-skillsets", "--version", "1.2.3", "--dir", dir], { baseUrl });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(marker(dir), "desktop");
  const manifest = JSON.parse(readFileSync(join(dir, identity, "cloudless.package.json"), "utf8"));
  assert.notEqual(statSync(join(dir, identity, manifest.backends[0].path)).mode & 0o111, 0);
  assert.deepEqual(readdirSync(dir), [identity]);
  assert.match(result.stderr, /install the Package from/);
});

test("installs the macOS build on Apple silicon", () => {
  const { baseUrl } = release();
  const dir = scratch();
  const result = install(["cloudless-agent", "--version", "v1.2.3", "--dir", dir], { baseUrl, os: "Darwin", arch: "arm64" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(marker(dir), "mac");
});

test("--headless installs the headless build and an executable setup script", () => {
  const { baseUrl } = release();
  const dir = scratch();
  const result = install(["cloudless-external-gateway", "--headless", "--version", "1.2.3", "--dir", dir], { baseUrl });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(marker(dir), "headless");
  assert.equal(statSync(join(dir, "example-setup")).mode & 0o777, 0o755);
  assert.match(result.stderr, /--print-template/);
});

test("--headless uses the Linux build when the release has no headless build", () => {
  const { baseUrl } = release({ builds: [{ target: linux }, { target: mac }] });
  const dir = scratch();
  const result = install(["cloudless-agent", "--headless", "--version", "1.2.3", "--dir", dir], { baseUrl });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(marker(dir), "desktop");
  assert.ok(existsSync(join(dir, "example-setup")));
});

test("replaces an earlier install and leaves no staging folders", () => {
  const { baseUrl } = release();
  const dir = scratch();
  mkdirSync(join(dir, identity));
  writeFileSync(join(dir, identity, "stale.txt"), "old\n");
  const result = install(["cloudless-skillsets", "--version", "1.2.3", "--dir", dir], { baseUrl });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(existsSync(join(dir, identity, "stale.txt")), false);
  assert.deepEqual(readdirSync(dir), [identity]);
  assert.match(result.stderr, /reload/);
});

test("refuses a zip that does not match SHA256SUMS and installs nothing", () => {
  const { baseUrl, assets } = release();
  writeFileSync(join(assets, `${identity}-1.2.3-${linux}.zip`), "tampered");
  const dir = scratch();
  const result = install(["cloudless-skillsets", "--version", "1.2.3", "--dir", dir], { baseUrl });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /does not match SHA256SUMS/);
  assert.deepEqual(readdirSync(dir), []);
});

test("refuses unsupported computers, --headless on macOS and unknown repositories", () => {
  const { baseUrl } = release();
  const intelMac = install(["cloudless-agent", "--version", "1.2.3"], { baseUrl, os: "Darwin", arch: "x86_64" });
  assert.notEqual(intelMac.status, 0);
  assert.match(intelMac.stderr, /no build for Darwin on x86_64/);

  const headlessMac = install(["cloudless-agent", "--headless", "--version", "1.2.3"], { baseUrl, os: "Darwin", arch: "arm64" });
  assert.notEqual(headlessMac.status, 0);
  assert.match(headlessMac.stderr, /--headless is for Linux/);

  const unknown = install(["cloudless-emojart-tutorial", "--version", "1.2.3"], { baseUrl });
  assert.notEqual(unknown.status, 0);
  assert.match(unknown.stderr, /unknown repository/);
});

test("refuses a release without a build for this computer", () => {
  const { baseUrl } = release({ builds: [{ target: mac }] });
  const result = install(["cloudless-agent", "--version", "1.2.3", "--dir", scratch()], { baseUrl });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /has no build for x86_64-unknown-linux-gnu/);
});

test("installs into ~/cloudless/desktop/packages or ~/cloudless/headless/packages with --yes", () => {
  const { baseUrl } = release();
  const home = scratch();
  assert.equal(install(["cloudless-skillsets", "--version", "1.2.3", "--yes"], { baseUrl, home }).status, 0);
  assert.ok(existsSync(join(home, "cloudless", "desktop", "packages", identity, "cloudless.package.json")));
  assert.equal(install(["cloudless-skillsets", "--headless", "--version", "1.2.3", "--yes"], { baseUrl, home }).status, 0);
  assert.ok(existsSync(join(home, "cloudless", "headless", "packages", identity, "cloudless.package.json")));
});

test("asks before creating the folder, and refuses without a terminal", () => {
  const { baseUrl } = release();

  const noTerminal = scratch();
  const refused = install(["cloudless-skillsets", "--version", "1.2.3"], { baseUrl, home: noTerminal });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /rerun with --yes/);
  assert.equal(existsSync(join(noTerminal, "cloudless")), false);

  const no = scratch();
  writeFileSync(join(no, "answers"), "n\n");
  const declined = install(["cloudless-skillsets", "--version", "1.2.3"], { baseUrl, home: no, tty: join(no, "answers") });
  assert.notEqual(declined.status, 0);
  assert.match(declined.stderr, /Create it\? \[y\/N\]/);
  assert.equal(existsSync(join(no, "cloudless")), false);

  const yes = scratch();
  writeFileSync(join(yes, "answers"), "y\n");
  const accepted = install(["cloudless-skillsets", "--version", "1.2.3"], { baseUrl, home: yes, tty: join(yes, "answers") });
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.ok(existsSync(join(yes, "cloudless", "desktop", "packages", identity)));
});

test("creates private folders and warns about a group-writable folder above the install", () => {
  const { baseUrl } = release();
  const home = scratch();
  const result = install(["cloudless-skillsets", "--version", "1.2.3", "--yes"], { baseUrl, home });
  assert.equal(result.status, 0, result.stderr);
  for (const folder of ["cloudless", "cloudless/desktop", "cloudless/desktop/packages"]) {
    assert.equal(statSync(join(home, folder)).mode & 0o022, 0, folder);
  }
  assert.doesNotMatch(result.stderr, new RegExp(`warning: ${home}/cloudless`));

  const shared = join(scratch(), "shared");
  mkdirSync(shared, { mode: 0o775 });
  chmodSync(shared, 0o775);
  const warned = install(["cloudless-skillsets", "--version", "1.2.3", "--dir", shared], { baseUrl });
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stderr, /warning: .*shared is group- or other-writable/);
});

test("refuses a version that is not x.y.z", () => {
  const { baseUrl } = release();
  const result = install(["cloudless-agent", "--version", "../../etc", "--dir", scratch()], { baseUrl });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /is not a release version/);
});
