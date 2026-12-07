import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const cli = fileURLToPath(new URL("../cli.mjs", import.meta.url));

test("setup is repeatable and repairs only a previously generated launcher", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "ftb-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const env = { ...process.env, HOME: home, OPENCODE_FIREFOX_BRIDGE_DIR: join(home, ".oc-firefox") };
  const command = (...args) => run(process.execPath, [cli, ...args], { env });
  const launcherDir = join(home, ".oc-firefox");
  const launcher = join(launcherDir, "native-host");
  const manifestDir = process.platform === "darwin"
    ? join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts")
    : join(home, ".mozilla", "native-messaging-hosts");
  const manifest = join(manifestDir, "local.opencode_firefox_session.json");

  await assert.rejects(command("doctor"), /Native host registration is missing/);
  const [first] = await Promise.all([command("setup"), command("setup")]);
  assert.match(first.stdout, /Firefox add-on: .*extension\/manifest\.json/);
  assert.equal(JSON.parse(await readFile(manifest, "utf8")).path, launcher);
  assert.deepEqual(await readdir(launcherDir), ["native-host"]);
  const installed = await readFile(launcher, "utf8");
  await assert.rejects(command("doctor"), /Open Firefox and click Firefox Tab Bridge/);

  const old = "#!/bin/sh\nexec '/opt/old Node/bin/node' '/old/owner'\\''s bridge/native.mjs' \"$@\"\n";
  await writeFile(launcher, old);
  await assert.rejects(command("setup"), /Existing file differs/);
  assert.equal(await readFile(launcher, "utf8"), old);
  await command("setup", "--repair");
  assert.equal(await readFile(launcher, "utf8"), installed);

  const unrelated = "#!/bin/sh\nexit 0\n";
  await writeFile(launcher, unrelated);
  await assert.rejects(command("setup", "--repair"), /Existing file differs/);
  assert.equal(await readFile(launcher, "utf8"), unrelated);
});
