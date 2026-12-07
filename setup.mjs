import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { extensionId, hostName } from "./bridge.mjs";

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const home = homedir();
const support = process.platform === "darwin" ? join(home, "Library", "Application Support") : home;
const manifests = process.platform === "darwin" ? join(support, "Mozilla", "NativeMessagingHosts")
  : join(support, ".mozilla", "native-messaging-hosts");
const launcherDir = join(home, ".oc-firefox");
const launcher = join(launcherDir, "native-host");
const manifest = join(manifests, `${hostName}.json`);
const command = `exec ${quote(process.execPath)} ${quote(fileURLToPath(new URL("native.mjs", import.meta.url)))} "$@"`;

if (!["darwin", "linux"].includes(process.platform)) throw new Error("macOS and Linux only.");
await mkdir(launcherDir, { recursive: true, mode: 0o700 });
await mkdir(manifests, { recursive: true });
await install(launcher, `#!/bin/sh\n${command}\n`, 0o700);
await install(manifest, `${JSON.stringify({
  name: hostName,
  description: "Local bridge between Firefox and OpenCode",
  path: launcher,
  type: "stdio",
  allowed_extensions: [extensionId],
}, null, 2)}\n`, 0o600);
console.log(`Firefox native host: ${manifest}`);
console.log(`Add to OpenCode: opencode mcp add firefox-tab-bridge --global -- ${quote(process.execPath)} ${quote(fileURLToPath(new URL("mcp.mjs", import.meta.url)))}`);

async function install(path, contents, mode) {
  try {
    await writeFile(path, contents, { mode, flag: "wx" });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    if (await readFile(path, "utf8") !== contents) throw new Error(`Existing file differs: ${path}`);
  }
}
