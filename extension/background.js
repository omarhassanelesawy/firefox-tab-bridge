const hostName = "local.opencode_firefox_session";
const linkAccess = { origins: ["*://*/*"] };
const sharedTabs = new Map();
const openingTabs = new Map();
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
    for (const pending of openingTabs.values()) pending.finish(false);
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
  const pending = openingTabs.get(tab.id);
  if (pending) {
    pending.invalid = true;
    pending.finish(false);
  }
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

browser.tabs.onRemoved.addListener((tabId) => {
  sharedTabs.delete(tabId);
  openingTabs.get(tabId)?.finish(false);
});
browser.tabs.onUpdated.addListener((tabId, changes, tab) => {
  const share = sharedTabs.get(tabId);
  if (share && (changes.status === "loading" ||
      (share.destination && changes.url && changes.url !== share.destination))) void release(tabId);

  const pending = openingTabs.get(tabId);
  if (!pending) return;
  const url = changes.url ?? tab.url;
  if ((pending.completed && changes.status === "loading") ||
      (url && url !== "about:blank" && url !== pending.destination)) {
    pending.invalid = true;
    pending.finish(false);
  } else if (changes.status === "complete" && url === pending.destination) {
    pending.completed = true;
    pending.finish(true);
  }
});

browser.permissions.onRemoved.addListener(() => {
  for (const pending of openingTabs.values()) {
    pending.invalid = true;
    pending.finish(false);
  }
  for (const [tabId, share] of sharedTabs) {
    if (share.destination) void release(tabId);
  }
});

async function getSharedTab(tabId) {
  const share = sharedTabs.get(tabId);
  if (!share) throw new Error("Click Tab Bridge MCP on this tab to share it.");
  const tab = await browser.tabs.get(tabId);
  const autoAllowed = !share.destination || await browser.permissions.contains(linkAccess);
  ensureShared(tabId, share);
  if (!tab.url || new URL(tab.url).origin !== share.origin || tab.incognito ||
      (share.destination && (tab.url !== share.destination || tab.status !== "complete" ||
        !autoAllowed))) {
    await release(tabId);
    throw new Error("The page changed. Click Tab Bridge MCP to share it again.");
  }
  return { tab: { id: tab.id, title: tab.title, origin: share.origin }, share, windowId: tab.windowId };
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
        tab.id, { method: "snapshot", args, origin: tab.origin, destination: share.destination }, { frameId },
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

function sendToControl(tab, share, method, args) {
  const frameId = share.targets.get(args.element_id);
  if (frameId === undefined) throw new Error("Take a fresh snapshot before acting.");
  return browser.tabs.sendMessage(
    tab.id, { method, args, origin: tab.origin, destination: share.destination }, { frameId },
  );
}

async function openLink(source, destination) {
  const { tab, share, windowId } = source;
  ensureShared(tab.id, share);
  // The opener keeps the new tab in the source tab's Firefox container.
  const opened = await browser.tabs.create({ windowId, openerTabId: tab.id, active: false, url: "about:blank" });
  const result = { tab_id: opened.id, shared: false };
  let timer;
  try {
    ensureShared(tab.id, share);
    const loaded = new Promise((finish) => {
      openingTabs.set(opened.id, { destination, finish });
      timer = setTimeout(() => finish(false), 8000);
    });
    await browser.tabs.update(opened.id, { url: destination });
    if (!await loaded || !await browser.permissions.contains(linkAccess)) return result;
    ensureShared(tab.id, share);
    const page = await browser.tabs.get(opened.id);
    ensureShared(tab.id, share);
    if (openingTabs.get(opened.id)?.invalid || page.url !== destination || page.status !== "complete" ||
        page.incognito || page.windowId !== windowId || sharedTabs.has(opened.id)) return result;
    sharedTabs.set(opened.id, { origin: new URL(destination).origin, destination, targets: new Map() });
    await setBadge(opened.id, true);
    result.shared = sharedTabs.get(opened.id)?.destination === destination;
    return result;
  } catch {
    return result;
  } finally {
    clearTimeout(timer);
    openingTabs.delete(opened.id);
  }
}

async function openLinks(source, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 5 ||
      ids.some((id) => typeof id !== "string" || !id || id.length > 256)) {
    throw new Error("Provide up to five link IDs from the latest snapshot.");
  }
  if (!await browser.permissions.contains(linkAccess)) {
    throw new Error("Enable automatic sharing in the Tab Bridge MCP extension settings.");
  }
  const { tab, share } = source;
  const targets = share.targets;
  const resolved = await Promise.all([...new Set(ids)].map((element_id) =>
    sendToControl(tab, share, "link_destination", { element_id })));
  const destinations = [...new Set(resolved)].map((href) => {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
      throw new Error("Only HTTP and HTTPS links can be opened.");
    }
    return url.href;
  });
  if (!await browser.permissions.contains(linkAccess)) throw new Error("Automatic sharing was disabled.");
  ensureShared(tab.id, share);
  if (share.targets !== targets) throw new Error("Take a fresh snapshot before opening links.");
  const results = await Promise.allSettled(destinations.map((destination) => openLink(source, destination)));
  return { tabs: results.map((result) => result.status === "fulfilled"
    ? result.value : { shared: false, error: "Firefox could not open the link." }) };
}

async function handle(method, args) {
  if (method === "list_tabs") {
    const tabs = await Promise.allSettled([...sharedTabs.keys()].map(getSharedTab));
    return tabs.filter((tab) => tab.status === "fulfilled").map((tab) => tab.value.tab);
  }

  const source = await getSharedTab(args.tab_id);
  const { tab, share } = source;
  if (method === "snapshot") return snapshot(tab, share, args);
  if (method === "open_links") return openLinks(source, args.element_ids);
  if (method === "navigate") {
    const url = new URL(args.url, tab.origin);
    if (url.origin !== tab.origin || url.username || url.password || !/^https?:$/.test(url.protocol)) {
      throw new Error("Navigation is limited to the site you shared.");
    }
    await browser.tabs.update(tab.id, { url: url.href });
    return { navigating: true, note: "If Firefox loads a new document, share the tab again to continue." };
  }

  if (!["click", "fill", "select"].includes(method)) throw new Error("Unknown Firefox action.");
  try {
    return await sendToControl(tab, share, method, args);
  } catch (error) {
    if (/receiving end does not exist/i.test(error.message)) {
      throw new Error("The document changed. Take a fresh snapshot.");
    }
    throw error;
  }
}
