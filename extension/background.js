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
    console.warn("Firefox Tab Bridge disconnected", port.error?.message ?? "");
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
  sharedTabs.set(tab.id, new URL(tab.url).origin);
  await setBadge(tab.id, true);
});

browser.tabs.onRemoved.addListener((tabId) => sharedTabs.delete(tabId));
browser.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status === "loading" && sharedTabs.has(tabId)) void release(tabId);
});

async function getSharedTab(tabId) {
  const origin = sharedTabs.get(tabId);
  if (!origin) throw new Error("Click Firefox Tab Bridge on this tab to share it.");
  const tab = await browser.tabs.get(tabId);
  if (!tab.url || new URL(tab.url).origin !== origin || tab.incognito) {
    await release(tabId);
    throw new Error("The page changed. Click Firefox Tab Bridge to share it again.");
  }
  return { id: tab.id, title: tab.title, origin };
}

async function handle(method, args) {
  if (method === "list_tabs") {
    const tabs = await Promise.allSettled([...sharedTabs.keys()].map(getSharedTab));
    return tabs.filter((tab) => tab.status === "fulfilled").map((tab) => tab.value);
  }

  const tab = await getSharedTab(args.tab_id);
  if (method === "navigate") {
    const url = new URL(args.url, tab.origin);
    if (url.origin !== tab.origin || url.username || url.password || !/^https?:$/.test(url.protocol)) {
      throw new Error("Navigation is limited to the site you shared.");
    }
    await browser.tabs.update(tab.id, { url: url.href });
    return { navigating: true, note: "If Firefox loads a new document, share the tab again to continue." };
  }

  await browser.scripting.executeScript({
    target: { tabId: tab.id },
    files: ["tab.js"],
  });
  if (sharedTabs.get(tab.id) !== tab.origin) throw new Error("The tab is no longer shared.");
  return browser.tabs.sendMessage(tab.id, { method, args, origin: tab.origin }, { frameId: 0 });
}
