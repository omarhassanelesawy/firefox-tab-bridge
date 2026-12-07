# Firefox Tab Bridge

Let OpenCode or another local MCP client use a tab in the Firefox window you
already have open. Share it with a click and keep the same page, profile, and
login. No second browser or desktop automation server is needed.

## Install

Requirements: Firefox 128+, Node.js 22+, and macOS or Linux. The end-to-end
workflow has been tested on macOS. The add-on is currently unsigned.

Clone or download this repository. From the project directory:

```sh
npm ci
node setup.mjs
```

1. For OpenCode, run the `opencode mcp add` command printed by setup. For another
   client, configure a local MCP server over stdio with the same Node executable
   and absolute `mcp.mjs` path shown in that command. Keep the checkout in place
   after setup so Firefox and the MCP client can find it.
2. In your existing Firefox window, open `about:debugging#/runtime/this-firefox`,
   select **Load Temporary Add-on**, and choose `extension/manifest.json` from
   the checkout. Firefox removes temporary add-ons when it quits; reload this
   one after restarting Firefox.

## Share a tab

On the page you want to share, click **Firefox Tab Bridge** in Firefox’s
Extensions menu. Pin it to the toolbar to see the **ON** badge. Click again to
stop sharing that tab. In OpenCode, ask:

> Use the `firefox-tab-bridge` MCP to list my shared Firefox tabs and summarize the
> page I shared.

The MCP can also click, fill ordinary text fields, and navigate within the same
site. Firefox ends sharing whenever the tab loads a new document, even on the
same site; click the add-on again to share the new page. Unshared tabs, private
windows, Firefox internal pages, and embedded frames are out of scope. Use
Firefox directly for passwords and other sign-in steps.

## How it connects

The add-on uses Firefox Native Messaging to reach a local host. The MCP server
connects to that host through a user-private Unix socket, with no network listener.
Shared page content is available to your MCP client and may be sent to its model
provider. Share only pages you intend the client to read.

## License

[Apache 2.0](LICENSE). The project grew out of an experiment alongside
[Munim Computer Use](https://github.com/munimtechnologies/munim-computer-use)
and runs independently of it.
