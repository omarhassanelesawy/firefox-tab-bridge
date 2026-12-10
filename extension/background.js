const hostName = "local.opencode_firefox_session";
const sharedTabs = new Map();
let bridge;

function setBadge(tabId, shared) {
  return browser.action.setBadgeText({ tabId, text: shared ? "ON" : "" }).catch(() => {});
}

function release(tabId) {
  sharedTabs.delete(tabId);
  return setBadge(tabId, false);
}

function connect() {
  if (bridge) return;
  const port = browser.runtime.connectNative(hostName);
  bridge = port;
  port.onDisconnect.addListener(() => {
    bridge = undefined;
    for (const tabId of sharedTabs.keys()) void release(tabId);
    console.warn("Tab Bridge MCP disconnected", port.error?.message ?? "");
  });
  port.onMessage.addListener(async ({ id, method, args }) => {
    try {
      const result = await handle(method, args);
      port.postMessage({ id, result });
    } catch (error) {
      if (bridge === port) port.postMessage({ id, error: error.message });
    }
  });
}

browser.action.onClicked.addListener(async (tab) => {
  if (sharedTabs.has(tab.id)) {
    await release(tab.id);
    return;
  }
  if (tab.incognito || !/^https?:\/\//.test(tab.url ?? "")) {
    await browser.action.setBadgeText({ tabId: tab.id, text: "N/A" });
    return;
  }
  connect();
  sharedTabs.set(tab.id, { origin: new URL(tab.url).origin, targets: new Map() });
  await setBadge(tab.id, true);
});

browser.tabs.onRemoved.addListener((tabId) => sharedTabs.delete(tabId));
browser.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status === "loading" && sharedTabs.has(tabId)) void release(tabId);
});

async function getSharedTab(tabId) {
  const share = sharedTabs.get(tabId);
  if (!share) throw new Error("Click Tab Bridge MCP on this tab to share it.");
  const tab = await browser.tabs.get(tabId);
  ensureShared(tabId, share);
  if (!tab.url || new URL(tab.url).origin !== share.origin || tab.incognito) {
    await release(tabId);
    throw new Error("The page changed. Click Tab Bridge MCP to share it again.");
  }
  return { tab: { id: tab.id, title: tab.title, origin: share.origin }, share };
}

function ensureShared(tabId, share) {
  if (sharedTabs.get(tabId) !== share) throw new Error("The tab is no longer shared.");
}

async function snapshot(tab, share, args) {
  // Each snapshot owns its routing table, so a newer snapshot invalidates old IDs.
  const targets = new Map();
  share.targets = targets;
  const injected = await browser.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    files: ["tab.js"],
  });
  ensureShared(tab.id, share);
  const results = await Promise.all(injected.map(async ({ frameId }) => {
    try {
      const page = await browser.tabs.sendMessage(
        tab.id, { method: "snapshot", args, origin: tab.origin }, { frameId },
      );
      return page && { frameId, page };
    } catch (error) {
      if (frameId === 0) throw error;
      // An embedded document can go away while the rest of the tab stays put.
      return null;
    }
  }));
  ensureShared(tab.id, share);
  if (share.targets !== targets) throw new Error("A newer snapshot replaced this one.");
  const pages = results.filter(Boolean);
  const top = pages.find(({ frameId }) => frameId === 0);
  if (!top) throw new Error("Could not read the shared page.");
  for (const { frameId, page } of pages) {
    for (const { id } of page.elements) targets.set(id, frameId);
  }
  const frames = pages.filter(({ frameId }) => frameId !== 0)
    .map(({ frameId, page }) => ({ frameId, ...page }));
  return { ...top.page, ...(frames.length ? { frames } : {}) };
}

async function handle(method, args) {
  if (method === "list_tabs") {
    const tabs = await Promise.allSettled([...sharedTabs.keys()].map(getSharedTab));
    return tabs.filter((tab) => tab.status === "fulfilled").map((tab) => tab.value.tab);
  }

  const { tab, share } = await getSharedTab(args.tab_id);
  if (method === "snapshot") return snapshot(tab, share, args);
  if (method === "navigate") {
    const url = new URL(args.url, tab.origin);
    if (url.origin !== tab.origin || url.username || url.password || !/^https?:$/.test(url.protocol)) {
      throw new Error("Navigation is limited to the site you shared.");
    }
    await browser.tabs.update(tab.id, { url: url.href });
    return { navigating: true, note: "If Firefox loads a new document, share the tab again to continue." };
  }

  const frameId = share.targets.get(args.element_id);
  if (frameId === undefined) throw new Error("Take a fresh snapshot before acting.");
  try {
    return await browser.tabs.sendMessage(tab.id, { method, args, origin: tab.origin }, { frameId });
  } catch (error) {
    if (/receiving end does not exist/i.test(error.message)) {
      throw new Error("The document changed. Take a fresh snapshot.");
    }
    throw error;
  }
}
