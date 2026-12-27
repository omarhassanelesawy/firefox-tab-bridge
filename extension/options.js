const access = { origins: ["*://*/*"] };
const toggle = document.querySelector("#toggle");
const status = document.querySelector("#status");
let enabled = false;

async function update() {
  enabled = await browser.permissions.contains(access);
  toggle.textContent = enabled ? "Turn off automatic sharing" : "Enable automatic sharing";
  toggle.disabled = false;
}

toggle.addEventListener("click", async () => {
  toggle.disabled = true;
  try {
    const changed = enabled ? await browser.permissions.remove(access)
      : await browser.permissions.request(access);
    status.textContent = changed ? "Setting updated." : "Permission was not changed.";
  } catch {
    status.textContent = "Firefox could not change the permission.";
  }
  await update();
});

browser.permissions.onAdded.addListener(update);
browser.permissions.onRemoved.addListener(update);
void update();
