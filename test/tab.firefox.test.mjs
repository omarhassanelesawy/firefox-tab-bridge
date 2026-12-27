import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const firefoxBin = process.env.FIREFOX_BIN;
const tabScript = await readFile(new URL("../extension/tab.js", import.meta.url), "utf8");
const fixture = `<!doctype html>
<title>Projects</title>
<style>
  nav { height: 100px; overflow-y: auto; }
  .spacer { height: 500px; }
  #delivery { cursor: pointer; }
</style>
<nav>
  <p>Units Delivery Service</p>
  <div class="spacer"></div>
  <div id="delivery"><span>Units Delivery Service</span></div>
  <div role="menuitem" aria-labelledby="reports-label"><span id="reports-label">Reports</span></div>
  <div role="treeitem" aria-disabled="true">Disabled project</div>
  <a href="#projects">Projects</a>
  <a href="https://example.test/task">Related task</a>
  <a href="/attachment" download>Download file</a>
  <a href="mailto:example@example.test">Email</a>
</nav>
<main></main>
<script>
  const main = document.querySelector("main");
  document.querySelector("#delivery").addEventListener("click", () => {
    main.innerHTML = '<h1>Units ready for delivery</h1><button id="start">Start</button>';
    main.querySelector("#start").onclick = () => {
      main.innerHTML = \`<h1>Unit listing</h1><button role="tab">Delivered units</button>
        <label for="size">Items per page</label>
        <select id="size">
          <option>10</option><option>25</option><option hidden>Hidden</option>
          <optgroup label="Unavailable" disabled><option>100</option></optgroup>
        </select>
        <button aria-label="Display options" role="combobox">Choose an option</button>
        <div role="listbox" hidden><div role="option">Compact</div></div>
        <output></output>\`;
      const combo = main.querySelector('[role=combobox]');
      combo.onclick = () => { combo.nextElementSibling.hidden = false; };
      combo.nextElementSibling.firstElementChild.onclick = () => { combo.textContent = "Compact"; };
      const size = main.querySelector("select");
      for (const event of ["input", "change"]) {
        size.addEventListener(event, () => {
          main.querySelector("output").textContent += event + ":" + size.value + " ";
        });
      }
    };
  });
</script>`;

async function openFirefox(t, origin) {
  const profile = await mkdtemp(join(tmpdir(), "ftb-firefox-"));
  await writeFile(join(profile, "user.js"), `
    user_pref("browser.aboutwelcome.enabled", false);
    user_pref("browser.shell.checkDefaultBrowser", false);
    user_pref("browser.startup.page", 0);
    user_pref("app.update.disabledForTesting", true);
  `);
  const process = spawn(firefoxBin, ["--headless", "--no-remote", "--profile", profile,
    "--remote-debugging-port", "0", "about:blank"]);
  const exited = new Promise((resolve) => process.once("close", resolve));
  t.after(async () => {
    process.kill();
    await exited;
    await rm(profile, { recursive: true, force: true });
  });
  const endpoint = await new Promise((resolve, reject) => {
    let output = "";
    const read = (chunk) => {
      output += chunk;
      const match = output.match(/WebDriver BiDi listening on (ws:\/\/[^\s]+)/);
      if (match) resolve(`${match[1]}/session`);
    };
    const timer = setTimeout(() => reject(new Error(`Firefox did not start WebDriver BiDi:\n${output}`)), 35000);
    process.stderr.on("data", read);
    process.stdout.on("data", read);
    process.once("error", reject);
    process.once("exit", (code) => reject(new Error(`Firefox exited (${code}):\n${output}`)));
    t.after(() => clearTimeout(timer));
  });
  const socket = new WebSocket(endpoint);
  t.after(() => socket.close());
  await once(socket, "open");
  let sequence = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const response = JSON.parse(data);
    pending.get(response.id)?.(response);
    pending.delete(response.id);
  });
  const command = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, (reply) => reply.type === "success" ? resolve(reply.result) : reject(new Error(reply.message)));
    socket.send(JSON.stringify({ id, method, params }));
  });
  await command("session.new", { capabilities: {} });
  const { contexts: [{ context }] } = await command("browsingContext.getTree", {});
  await command("browsingContext.navigate", { context, url: origin, wait: "complete" });
  return async (expression) => {
    const result = await command("script.evaluate", { expression, target: { context }, awaitPromise: true });
    assert.equal(result.type, "success", result.exceptionDetails?.text);
    return result.result.value;
  };
}

test("Firefox discovers a clipped custom sidebar row and exposes ordinary selection controls", {
  skip: firefoxBin ? false : "Set FIREFOX_BIN to run the real Firefox DOM test.",
  timeout: 45000,
}, async (t) => {
  const server = createServer((_, response) => {
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.end(fixture);
  }).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const evaluate = await openFirefox(t, origin);
  await evaluate(`globalThis.browser = { runtime: { id: "test-extension", onMessage: {
    addListener(listener) { globalThis.handle = listener; }
  } } }; ${tabScript}`);
  const invoke = async (method, args = {}) => {
    const message = JSON.stringify({ method, args, origin });
    return JSON.parse(await evaluate(`handle(${message}, { id: "test-extension" })
      .then(JSON.stringify, (error) => JSON.stringify({ error: error.message }))`));
  };
  assert.equal(await evaluate(`document.querySelector("#delivery").getBoundingClientRect().top >
    document.querySelector("nav").getBoundingClientRect().bottom`), true);
  let page = await invoke("snapshot");
  const matching = page.elements.filter(({ label }) => label === "Units Delivery Service");
  assert.equal(matching.length, 1, "the identical static label and inner span must not get targets");
  assert.equal(matching[0].role, "custom");
  assert.ok(page.elements.some(({ label, role }) => label === "Reports" && role === "menuitem"));
  assert.ok(page.elements.some(({ label, role }) => label === "Projects" && role === "a"));
  const related = page.elements.find(({ label }) => label === "Related task");
  assert.equal(related.openable, true);
  assert.equal(await invoke("link_destination", { element_id: related.id }), "https://example.test/task");
  assert.ok(!page.elements.find(({ label }) => label === "Download file").openable);
  assert.ok(!page.elements.find(({ label }) => label === "Email").openable);
  await evaluate(`document.querySelector('[href="https://example.test/task"]').href = "https://example.test/changed"`);
  assert.match((await invoke("link_destination", { element_id: related.id })).error, /destination changed/);
  const disabled = page.elements.find(({ role }) => role === "treeitem");
  assert.equal(disabled.disabled, true);
  assert.match((await invoke("click", { element_id: disabled.id })).error, /fresh snapshot/);
  assert.deepEqual(await invoke("click", { element_id: matching[0].id }), { ok: true });

  page = await invoke("snapshot");
  assert.match(page.text, /Units ready for delivery/);
  const start = page.elements.find(({ label }) => label === "Start");
  assert.deepEqual(await invoke("click", { element_id: start.id }), { ok: true });
  page = await invoke("snapshot");
  assert.ok(page.elements.some(({ label, role }) => label === "Delivered units" && role === "tab"));
  const size = page.elements.find(({ label }) => label === "Items per page");
  assert.deepEqual(size.options, [
    { index: 0, label: "10", disabled: false, selected: true },
    { index: 1, label: "25", disabled: false, selected: false },
    { index: 3, label: "100", disabled: true, selected: false },
  ]);
  for (const option_index of [2, 3]) {
    assert.match((await invoke("select", { element_id: size.id, option_index })).error, /unavailable/);
  }
  assert.deepEqual(await invoke("select", { element_id: size.id, option_index: 1 }), { ok: true });
  assert.equal(await evaluate('document.querySelector("output").textContent.trim()'), "input:25 change:25");
  await evaluate('document.querySelector("select").options[1].value = "changed"');
  assert.match((await invoke("select", { element_id: size.id, option_index: 1 })).error, /changed/);

  assert.ok(!page.elements.some(({ role }) => role === "option"));
  const combo = page.elements.find(({ role }) => role === "combobox");
  assert.deepEqual(await invoke("click", { element_id: combo.id }), { ok: true });
  page = await invoke("snapshot");
  const option = page.elements.find(({ role }) => role === "option");
  assert.equal(option.label, "Compact");
  assert.deepEqual(await invoke("click", { element_id: option.id }), { ok: true });
  assert.equal(await evaluate('document.querySelector("[role=combobox]").textContent'), "Compact");

  await evaluate(`document.body.insertAdjacentHTML("afterbegin", "<button>Leading</button>".repeat(150)); true`);
  page = await invoke("snapshot");
  assert.equal(page.elements.length, 150);
  assert.equal(page.elementsTruncated, true);
  page = await invoke("snapshot", { control_label: "units delivery" });
  assert.equal(page.elements.length, 1);
  assert.equal(page.elements[0].role, "custom");
  assert.match((await invoke("click", { element_id: option.id })).error, /fresh snapshot/);
  await evaluate('document.querySelector("#delivery").style.cursor = "auto"');
  assert.match((await invoke("click", { element_id: page.elements[0].id })).error, /fresh snapshot/);
});
