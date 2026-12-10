import { randomUUID } from "node:crypto";
import { lstat, mkdir } from "node:fs/promises";
import net from "node:net";
import { endianness, homedir } from "node:os";
import { join } from "node:path";

export const extensionId = "opencode-firefox-session@localhost";
export const hostName = "local.opencode_firefox_session";
export const maxBytes = 512 * 1024;
const directory = process.env.OPENCODE_FIREFOX_BRIDGE_DIR ?? join(homedir(), ".oc-firefox");
const socketPath = join(directory, "bridge.sock");
const littleEndian = endianness() === "LE";

export async function checkPrivateDirectory(path = directory) {
  const stats = await lstat(path);
  if (!stats.isDirectory() || stats.uid !== process.getuid() || (stats.mode & 0o077) !== 0) {
    throw new Error(`Firefox bridge directory must be owned by you and private: ${path}`);
  }
}

async function checkSocket() {
  await checkPrivateDirectory();
  const stats = await lstat(socketPath);
  if (!stats.isSocket() || stats.uid !== process.getuid()) {
    throw new Error("Firefox bridge path is not your local socket.");
  }
}

function readLine(socket, onMessage) {
  let data = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    data = Buffer.concat([data, chunk]);
    if (data.length > maxBytes) {
      socket.destroy(new Error("Firefox bridge message is too large."));
      return;
    }
    const newline = data.indexOf(10);
    if (newline < 0) return;
    socket.removeAllListeners("data");
    try {
      onMessage(JSON.parse(data.subarray(0, newline).toString("utf8")));
    } catch (error) {
      socket.destroy(error);
    }
  });
}

function sendFrame(message) {
  const body = Buffer.from(JSON.stringify(message));
  const header = Buffer.alloc(4);
  if (littleEndian) header.writeUInt32LE(body.length);
  else header.writeUInt32BE(body.length);
  process.stdout.write(Buffer.concat([header, body]));
}

export async function runNativeHost() {
  if (process.argv[3] !== extensionId) throw new Error("Unexpected Firefox extension ID.");
  process.umask(0o077);
  await mkdir(directory, { mode: 0o700, recursive: true });
  await checkPrivateDirectory();
  const requests = new Map();
  const sockets = new Set();
  const server = net.createServer((socket) => {
    const id = randomUUID();
    sockets.add(socket);
    socket.setTimeout(20000, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      requests.delete(id);
      sockets.delete(socket);
    });
    readLine(socket, ({ method, args }) => {
      requests.set(id, socket);
      sendFrame({ id, method, args });
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, resolve);
  });

  let data = Buffer.alloc(0);
  function stop() {
    process.stdin.pause();
    for (const socket of sockets) socket.destroy();
    server.close();
  }
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  process.stdin.on("end", stop);
  process.stdin.on("data", (chunk) => {
    data = Buffer.concat([data, chunk]);
    while (data.length >= 4) {
      const size = littleEndian ? data.readUInt32LE() : data.readUInt32BE();
      if (size > maxBytes) {
        stop();
        return;
      }
      if (data.length < size + 4) return;
      let response;
      try {
        response = JSON.parse(data.subarray(4, 4 + size).toString("utf8"));
      } catch {
        stop();
        return;
      }
      data = data.subarray(4 + size);
      const socket = requests.get(response.id);
      requests.delete(response.id);
      socket?.end(`${JSON.stringify(response)}\n`);
    }
  });
}

export async function callFirefox(method, args, { signal } = {}) {
  try {
    await checkSocket();
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    throw new Error("Open Firefox and click Tab Bridge MCP on the tab you want to share.");
  }
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ path: socketPath, signal });
    socket.setTimeout(18000, () => socket.destroy(new Error("Firefox did not respond.")));
    socket.on("error", reject);
    socket.on("close", () => reject(new Error("The Firefox connection closed before responding.")));
    socket.on("connect", () => socket.write(`${JSON.stringify({ method, args })}\n`));
    readLine(socket, (response) => {
      socket.destroy();
      if (response.error) reject(new Error(response.error));
      else resolve(response.result);
    });
  });
}
