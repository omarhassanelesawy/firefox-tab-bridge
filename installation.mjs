import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { callFirefox, checkPrivateDirectory, extensionId, hostName } from "./bridge.mjs";

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
const home = homedir();
const manifests = process.platform === "darwin"
  ? join(home, "Library", "Application Support", "Mozilla", "NativeMessagingHosts")
  : join(home, ".mozilla", "native-messaging-hosts");
const launcherDir = join(home, ".oc-firefox");
const launcher = join(launcherDir, "native-host");
const manifest = join(manifests, `${hostName}.json`);
const nativePath = fileURLToPath(new URL("native.mjs", import.meta.url));
const serverPath = fileURLToPath(new URL("mcp.mjs", import.meta.url));
const addonPath = fileURLToPath(new URL("extension/manifest.json", import.meta.url));
const launchScript = `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(nativePath)} "$@"\n`;
const manifestContents = `${JSON.stringify({
  name: hostName,
  description: "Local bridge between Firefox and OpenCode",
  path: launcher,
  type: "stdio",
  allowed_extensions: [extensionId],
}, null, 2)}\n`;

function checkPlatform() {
  if (!["darwin", "linux"].includes(process.platform)) throw new Error("macOS and Linux only.");
}

export async function setup({ repair = false } = {}) {
  checkPlatform();
  await mkdir(launcherDir, { recursive: true, mode: 0o700 });
  await checkPrivateDirectory(launcherDir);
  await mkdir(manifests, { recursive: true });
  await install(manifest, manifestContents, 0o600);
  await install(launcher, launchScript, 0o700, repair);
  console.log(`Firefox native host: ${manifest}`);
  console.log(`Firefox add-on: ${addonPath}`);
  console.log(`Add to OpenCode: opencode mcp add firefox-tab-bridge --global -- ${quote(process.execPath)} ${quote(serverPath)}`);
}

export async function doctor() {
  checkPlatform();
  try {
    await checkPrivateDirectory(launcherDir);
    await checkInstalled(manifest, manifestContents, 0o600);
    await checkInstalled(launcher, launchScript, 0o700);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Error("Native host registration is missing. Run firefox-tab-bridge setup.");
  }
  console.log("Native host registration matches this installation.");
  const tabs = await callFirefox("list_tabs", {});
  console.log(`Firefox connection OK. Shared tabs: ${tabs.length}`);
  if (tabs.length === 0) console.log("Click Firefox Tab Bridge on a tab to share it.");
}

async function readInstalled(path, mode) {
  const stats = await lstat(path);
  if (!stats.isFile() || stats.uid !== process.getuid() || (stats.mode & 0o777) !== mode) {
    throw new Error(`Expected an owned, private Firefox Tab Bridge file: ${path}`);
  }
  return readFile(path, "utf8");
}

async function checkInstalled(path, contents, mode) {
  if (await readInstalled(path, mode) !== contents) throw new Error(`Existing file differs: ${path}`);
}

async function install(path, contents, mode, repair = false) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, contents, { mode, flag: "wx" });
  try {
    await link(temporary, path);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    const previous = await readInstalled(path, mode);
    if (previous === contents) return;
    // Match only the shell launcher emitted by this project, including paths quoted by quote().
    if (!repair || !/^#!\/bin\/sh\nexec '(?:[^'\n]|'\\'')+' '(?:[^'\n]|'\\'')+\/native\.mjs' "\$@"\n$/.test(previous)) {
      throw new Error(`Existing file differs: ${path}`);
    }
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}
