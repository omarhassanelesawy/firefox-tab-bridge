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
    permissions: { onRemoved: inertEvent },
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

test("automatically share only bridge-created tabs that reach the selected links", async () => {
  const source = { id: 7, windowId: 4, url: "https://example.com/story", title: "Story" };
  const tabs = new Map([[7, source], [8, { ...source, id: 8 }]]);
  const links = new Map([
    ["qa", "https://qa.example.com/ticket"],
    ["feature", "https://example.com/feature"],
    ["redirect", "https://example.com/redirect"],
  ]);
  let allowed = false;
  let nextTab = 9;
  let reply, handle, toggle, onUpdated, onPermissionRemoved;
  const inertEvent = { addListener() {} };
  const browser = {
    action: {
      setBadgeText: async () => {},
      onClicked: { addListener: (listener) => { toggle = listener; } },
    },
    runtime: {
      connectNative: () => ({
        onDisconnect: inertEvent,
        onMessage: { addListener: (listener) => { handle = listener; } },
        postMessage: (message) => { reply = message; },
      }),
    },
    permissions: {
      contains: async () => allowed,
      onRemoved: { addListener: (listener) => { onPermissionRemoved = listener; } },
    },
    scripting: { executeScript: async () => [{ frameId: 0 }] },
    tabs: {
      onRemoved: inertEvent,
      onUpdated: { addListener: (listener) => { onUpdated = listener; } },
      get: async (id) => tabs.get(id),
      sendMessage: async (id, { method, args, destination }) => {
        if (method === "snapshot") {
          if (id === 7) return { elements: [...links.keys()].map((id) => ({ id, openable: true })) };
          assert.equal(destination, tabs.get(id).url);
          return { elements: [] };
        }
        assert.equal(method, "link_destination");
        return links.get(args.element_id);
      },
      create: async ({ windowId, openerTabId, active, url }) => {
        assert.equal(windowId, source.windowId);
        assert.equal(openerTabId, source.id);
        assert.equal(active, false);
        assert.equal(url, "about:blank");
        const tab = { id: nextTab++, windowId, url };
        tabs.set(tab.id, tab);
        return tab;
      },
      update: async (id, { url }) => {
        const page = tabs.get(id);
        // Firefox can finish the initial about:blank load without revealing its URL.
        onUpdated(id, { status: "complete" }, {});
        onUpdated(id, { status: "loading" }, {});
        page.url = url === links.get("redirect") ? "https://login.example.org/" : url;
        page.status = "complete";
        onUpdated(id, { status: "complete", url: page.url }, page);
      },
    },
  };
  runInNewContext(background, { browser, URL, setTimeout, clearTimeout });
  await toggle(source);
  async function call(method, args = {}) {
    await handle({ id: 1, method, args: { tab_id: 7, ...args } });
    return JSON.parse(JSON.stringify(reply));
  }

  await call("snapshot");
  assert.match((await call("open_links", { element_ids: ["qa"] })).error, /Enable automatic sharing/);
  assert.equal(tabs.size, 2);
  allowed = true;
  assert.match((await call("open_links", { element_ids: ["qa", "stale"] })).error, /fresh snapshot/);
  assert.equal(tabs.size, 2);
  const { result } = await call("open_links", { element_ids: ["qa", "feature", "redirect"] });
  assert.deepEqual(result.tabs, [
    { tab_id: 9, shared: true }, { tab_id: 10, shared: true }, { tab_id: 11, shared: false },
  ]);
  assert.deepEqual((await call("list_tabs")).result.map(({ id }) => id), [7, 9, 10]);
  assert.deepEqual((await call("snapshot", { tab_id: 9 })).result, { elements: [] });
  assert.match((await call("snapshot", { tab_id: 11 })).error, /share it/);
  assert.match((await call("snapshot", { tab_id: 8 })).error, /share it/);

  onUpdated(9, { status: "loading" }, tabs.get(9));
  assert.match((await call("snapshot", { tab_id: 9 })).error, /share it/);
  allowed = false;
  onPermissionRemoved();
  assert.deepEqual((await call("list_tabs")).result.map(({ id }) => id), [7]);
});
