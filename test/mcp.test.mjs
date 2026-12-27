import assert from "node:assert/strict";
import { once } from "node:events";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("MCP waits for updated rows, bounds the wait, and forwards control actions", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "ftb-mcp-"));
  await chmod(dir, 0o700);
  const requests = [];
  let loading = false;
  let update;
  let textTruncated = false;
  const server = createServer((socket) => {
    socket.setEncoding("utf8");
    socket.on("error", () => socket.destroy());
    let data = "";
    socket.on("data", (chunk) => {
      data += chunk;
      if (!data.endsWith("\n")) return;
      const request = JSON.parse(data);
      requests.push(request);
      if (request.method === "click") {
        loading = true;
        update = setTimeout(() => { loading = false; }, 500);
      }
      const result = request.method === "snapshot" ? {
        text: `Records 11–20\n${loading ? "Previous row" : "Updated row"}`,
        textTruncated,
        elements: [{ id: "page-size", label: "Items per page" }],
      } : { ok: true };
      socket.end(`${JSON.stringify({ result })}\n`);
    });
  }).listen(join(dir, "bridge.sock"));
  const client = new Client({ name: "test", version: "1.0.0" });
  t.after(async () => {
    clearTimeout(update);
    await client.close();
    await new Promise((resolve) => server.close(resolve));
    await rm(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../mcp.mjs", import.meta.url))],
    env: { OPENCODE_FIREFOX_BRIDGE_DIR: dir },
  }));
  const call = (name, args) => client.callTool({ name: `browser_${name}`, arguments: { tab_id: 7, ...args } });
  const resultText = (result) => result.content[0].text;
  assert.deepEqual(JSON.parse(resultText(await call("click", { element_id: "next" }))), { ok: true });
  assert.match(resultText(await call("snapshot")), /Records 11–20\\nPrevious row/);
  const updated = await call("wait_for_text", { text: "updated   ROW", state: "present" });
  assert.match(resultText(updated), /Updated row/);
  assert.ok(requests.filter(({ method }) => method === "snapshot").length >= 3);

  const timedOut = await call("wait_for_text", { text: "Never appears", state: "present", timeout_ms: 250 });
  assert.equal(timedOut.isError, true);
  assert.match(resultText(timedOut), /Timed out/);
  const gone = await call("wait_for_text", { text: "Previous row", state: "absent" });
  assert.match(resultText(gone), /Updated row/);
  textTruncated = true;
  const partial = await call("wait_for_text", { text: "Previous row", state: "absent" });
  assert.equal(partial.isError, true);
  assert.match(resultText(partial), /truncated/);

  await call("snapshot", { control_label: "Items per page" });
  assert.deepEqual(requests.at(-1), { method: "snapshot", args: { tab_id: 7, control_label: "Items per page" } });
  await call("select", { element_id: "page-size", option_index: 1 });
  assert.deepEqual(requests.at(-1), { method: "select", args: { tab_id: 7, element_id: "page-size", option_index: 1 } });
  await call("open_links", { element_ids: ["qa", "feature"] });
  assert.deepEqual(requests.at(-1), { method: "open_links", args: { tab_id: 7, element_ids: ["qa", "feature"] } });
  const invalidLinks = await call("open_links", { element_ids: ["qa", 1] });
  assert.equal(invalidLinks.isError, true);
  assert.match(resultText(invalidLinks), /element_ids/);
  const invalidOption = await call("select", { element_id: "page-size", option_index: -1 });
  assert.equal(invalidOption.isError, true);
  assert.match(resultText(invalidOption), /option_index/);
});
