import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const background = await readFile(new URL("../extension/background.js", import.meta.url), "utf8");

test("a shared tab snapshots embedded controls and routes actions to their frame", async () => {
  const tab = { id: 7, url: "https://example.com/cycle", title: "Test cycle" };
  const inertEvent = { addListener() {} };
  let toggleShare;
  let onMessage;
  let reply;
  let lastAction;
  let frameControl = "attachment";
  const browser = {
    action: {
      setBadgeText: async () => {},
      onClicked: { addListener: (listener) => { toggleShare = listener; } },
    },
    runtime: {
      connectNative: () => ({
        onDisconnect: inertEvent,
        onMessage: { addListener: (listener) => { onMessage = listener; } },
        postMessage: (message) => { reply = message; },
      }),
    },
    scripting: {
      executeScript: async ({ target }) => {
        assert.equal(target.tabId, tab.id);
        assert.equal(target.allFrames, true);
        return [{ frameId: 0 }, { frameId: 2 }, { frameId: 3 }];
      },
    },
    tabs: {
      onRemoved: inertEvent,
      onUpdated: inertEvent,
      get: async () => tab,
      sendMessage: async (_, message, { frameId }) => {
        if (frameId === 3) throw new Error("The shared document is no longer accessible.");
        if (message.method !== "snapshot") {
          lastAction = { frameId, elementId: message.args.element_id };
          return { ok: true };
        }
        return { title: "", text: "", elements: [{ id: frameId === 0 ? "top" : frameControl }] };
      },
    },
  };
  runInNewContext(background, { browser, URL });
  await toggleShare(tab);

  async function call(method, args = {}) {
    await onMessage({ id: 1, method, args: { tab_id: tab.id, ...args } });
    return reply;
  }

  const { result } = await call("snapshot");
  assert.equal(result.elements[0].id, "top");
  assert.equal(result.frames.length, 1);
  assert.equal(result.frames[0].elements[0].id, "attachment");

  assert.equal((await call("click", { element_id: "attachment" })).result.ok, true);
  assert.deepEqual(lastAction, { frameId: 2, elementId: "attachment" });

  frameControl = "new-attachment";
  await call("snapshot");
  assert.match((await call("click", { element_id: "attachment" })).error, /fresh snapshot/);
  await toggleShare(tab);
  assert.match((await call("click", { element_id: "new-attachment" })).error, /share it/);
});
