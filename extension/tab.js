(() => {
  if (globalThis.openCodeFirefoxSessionInstalled) return;
  globalThis.openCodeFirefoxSessionInstalled = true;

  const targets = new Map();
  const maxControls = 150;
  const maxOptions = 100;
  const roles = [
    "button", "link", "tab", "checkbox", "radio", "switch", "menuitem",
    "menuitemcheckbox", "menuitemradio", "treeitem", "combobox", "option",
  ];
  const controls = [
    "a[href]", "button", "input:not([type=hidden])", "textarea", "select", "summary",
    "[contenteditable=true]", "[onclick]", ...roles.map((role) => `[role~="${role}"]`),
  ].join(",");
  const navigation = "nav,aside,[role~=navigation],[role~=complementary],[role~=menu],[role~=tree]";
  const candidates = `${controls},:is(${navigation}) *,li,[role~=listitem],[tabindex]`;

  function labelFor(element) {
    const labelledBy = element.getAttribute("aria-labelledby")?.split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    const text = element.isContentEditable || element instanceof HTMLSelectElement
      ? "" : element.innerText || element.textContent;
    return [
      element.getAttribute("aria-label"), labelledBy,
      [...(element.labels ?? [])].map((label) => label.innerText).join(" "),
      element.getAttribute("placeholder"), element.getAttribute("alt"), text,
      element.getAttribute("title"), element.getAttribute("name"),
    ].find((label) => label?.trim())?.trim().replace(/\s+/g, " ").slice(0, 160) ?? "";
  }

  function visible(element) {
    return element.getClientRects().length > 0 && getComputedStyle(element).visibility === "visible";
  }

  function visibleSharedDocument(origin, destination) {
    try {
      for (let frame = window; frame !== window.top; frame = frame.parent) {
        if (frame.location.origin !== origin || !frame.frameElement ||
            !visible(frame.frameElement)) return false;
      }
      return window.top.location.origin === origin &&
        (!destination || window.top.location.href === destination);
    } catch {
      return false;
    }
  }

  function disabled(element) {
    return element.matches(":disabled") || Boolean(element.closest("[aria-disabled=true],[inert]"));
  }

  function controlRole(element) {
    if (element.matches(controls)) {
      return element.getAttribute("role")?.trim().split(/\s+/)[0] || element.localName;
    }
    // Some sidebars use a plain element with a JS listener. Target the
    // pointer-styled row rather than its text descendants or a control wrapper.
    const parent = element.parentElement;
    if (parent && element.matches(candidates) && getComputedStyle(element).cursor === "pointer" &&
        getComputedStyle(parent).cursor !== "pointer" && !parent.closest(controls) &&
        !element.querySelector(controls)) return "custom";
    return null;
  }

  function optionLabel(option) {
    return option.label.trim().replace(/\s+/g, " ").slice(0, 160);
  }

  function visibleOption(option) {
    const style = getComputedStyle(option);
    return !option.closest("[hidden]") && style.display !== "none" && style.visibility === "visible";
  }

  function selectOptions(element, limit) {
    const options = [];
    for (const [index, option] of Array.from(element.options).entries()) {
      if (!visibleOption(option)) continue;
      if (options.length === limit) return { options, optionsTruncated: true };
      options.push({ index, label: optionLabel(option), selected: option.selected, disabled: disabled(option) });
    }
    return { options };
  }

  function linkDestination(element) {
    if (element.localName !== "a" || !element.hasAttribute("href") ||
        !element.getAttribute("href").trim() || element.hasAttribute("download")) return null;
    try {
      const url = new URL(element.href);
      if (/^https?:$/.test(url.protocol) && !url.username && !url.password &&
          url.href.length <= 4096) return url.href;
    } catch {
      // An invalid or non-absolute href is not a destination.
    }
    return null;
  }

  function snapshot({ control_label } = {}) {
    targets.clear();
    const elements = [];
    const query = control_label?.trim().toLowerCase();
    let elementsTruncated = false;
    let remainingOptions = maxOptions;
    for (const element of document.querySelectorAll(candidates)) {
      if (!(element instanceof HTMLElement) || !visible(element)) continue;
      const role = controlRole(element);
      if (!role) continue;
      const label = labelFor(element);
      if ((role === "custom" && !label) || (query && !label.toLowerCase().includes(query))) continue;
      if (elements.length === maxControls) {
        elementsTruncated = true;
        break;
      }
      const id = crypto.randomUUID?.() ?? [...crypto.getRandomValues(new Uint32Array(4))].join("-");
      const entry = { id, role, label, disabled: disabled(element) };
      const href = entry.disabled ? null : linkDestination(element);
      if (href) entry.openable = true;
      let options;
      if (element instanceof HTMLSelectElement && !element.multiple) {
        options = new Map();
        Object.assign(entry, selectOptions(element, remainingOptions));
        remainingOptions -= entry.options.length;
        for (const { index, label } of entry.options) {
          const option = element.options[index];
          options.set(index, { option, label, value: option.value });
        }
      }
      targets.set(id, { element, label, role, options, href });
      elements.push(entry);
    }
    const text = (document.body?.innerText ?? "").trim();
    return {
      title: document.title,
      text: text.slice(0, 12000),
      elements,
      ...(elementsTruncated ? { elementsTruncated } : {}),
      ...(text.length > 12000 ? { textTruncated: true } : {}),
    };
  }

  function select(target, index) {
    const { element, options } = target;
    const saved = options?.get(index);
    const option = element instanceof HTMLSelectElement && element.options[index];
    if (!saved || element.multiple || option !== saved.option || optionLabel(option) !== saved.label ||
        option.value !== saved.value || disabled(option) || !visibleOption(option)) {
      throw new Error("This option is unavailable or changed. Take a fresh snapshot.");
    }
    if (element.selectedIndex === index) return;
    element.selectedIndex = index;
    element.dispatchEvent(new Event("input", { bubbles: true }));
    element.dispatchEvent(new Event("change", { bubbles: true }));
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

  browser.runtime.onMessage.addListener(({ method, args, origin, destination }, sender) => {
    if (sender.id !== browser.runtime.id || !visibleSharedDocument(origin, destination)) {
      return Promise.reject(new Error("The shared document is no longer accessible."));
    }
    if (method === "snapshot") return Promise.resolve(snapshot(args));

    const target = targets.get(args.element_id);
    const element = target?.element;
    if (!element?.isConnected || !visible(element) || controlRole(element) !== target.role ||
        labelFor(element) !== target.label || disabled(element)) {
      return Promise.reject(new Error("This element changed. Take a fresh snapshot."));
    }
    try {
      if (method === "link_destination") {
        if (!target.href || linkDestination(element) !== target.href) {
          throw new Error("This link is not openable or its destination changed. Take a fresh snapshot.");
        }
        return Promise.resolve(target.href);
      }
      if (method === "click") element.click();
      else if (method === "fill") fill(element, args.text);
      else if (method === "select") select(target, args.option_index);
      else throw new Error("Unsupported page action.");
      return Promise.resolve({ ok: true });
    } catch (error) {
      return Promise.reject(error);
    }
  });
})();
