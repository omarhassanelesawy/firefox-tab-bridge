(() => {
  if (globalThis.openCodeFirefoxSessionInstalled) return;
  globalThis.openCodeFirefoxSessionInstalled = true;

  const targets = new Map();
  const controls = [
    "a[href]", "button", "input:not([type=hidden])", "textarea", "select", "summary",
    "[contenteditable=true]", "[role=button]", "[role=link]", "[role=tab]", "[role=checkbox]",
  ].join(",");

  function labelFor(element) {
    const labelledBy = element.getAttribute("aria-labelledby")?.split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    return (element.getAttribute("aria-label") || labelledBy ||
      [...(element.labels ?? [])].map((label) => label.innerText).join(" ") ||
      element.getAttribute("placeholder") || element.getAttribute("alt") ||
      (element.isContentEditable ? "" : element.textContent) || element.getAttribute("title") ||
      element.getAttribute("name") || "").trim().replace(/\s+/g, " ").slice(0, 160);
  }

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  function snapshot() {
    targets.clear();
    const elements = [];
    for (const element of document.querySelectorAll(controls)) {
      if (!visible(element)) continue;
      const id = crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint32Array(4))].join("-");
      const label = labelFor(element);
      const disabled = element.matches(":disabled,[aria-disabled=true]");
      const role = element.getAttribute("role") ?? element.tagName.toLowerCase();
      targets.set(id, { element, label, role });
      elements.push({ id, role, label, disabled });
      if (elements.length === 150) break;
    }
    return {
      title: document.title,
      text: (document.body?.innerText ?? "").trim().slice(0, 12000),
      elements,
    };
  }

  function fill(element, text) {
    const prototype = element instanceof HTMLInputElement ? HTMLInputElement.prototype
      : element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : null;
    const autocomplete = element.getAttribute("autocomplete") ?? "";
    if (!prototype || element.readOnly ||
        (element instanceof HTMLInputElement && !["text", "search", "email", "url", "tel"].includes(element.type)) ||
        /password|one-time-code|cc-/i.test(autocomplete) ||
        /password|passcode|otp/i.test(labelFor(element))) {
      throw new Error("Only editable, non-credential text inputs can be filled.");
    }
    const setter = Object.getOwnPropertyDescriptor(prototype, "value").set;
    setter.call(element, text);
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
  }

  browser.runtime.onMessage.addListener(({ method, args, origin }, sender) => {
    if (sender.id !== browser.runtime.id || location.origin !== origin) {
      return Promise.reject(new Error("The shared site changed."));
    }
    if (method === "snapshot") return Promise.resolve(snapshot());

    const target = targets.get(args.element_id);
    const element = target?.element;
    if (!element?.isConnected || !visible(element) || labelFor(element) !== target.label ||
        element.matches(":disabled,[aria-disabled=true]")) {
      return Promise.reject(new Error("This element changed. Take a fresh snapshot."));
    }
    try {
      if (method === "click") element.click();
      else if (method === "fill") fill(element, args.text);
      else throw new Error("Unsupported page action.");
      return Promise.resolve({ ok: true });
    } catch (error) {
      return Promise.reject(error);
    }
  });
})();
