# Firefox Tab Bridge

Let your AI agent use a tab in the Firefox window you
already have open. Share it with a click and keep the same page, profile, and
login. No second browser or desktop automation server is needed.

## Install

Requirements: desktop Firefox 140+, Node.js 22+, and macOS or Linux. The
end-to-end workflow has been tested on macOS. Windows is not supported yet.
The published npm `0.1.0` add-on also works on Firefox 128–139.

Install from the [public npm registry](https://www.npmjs.com/package/firefox-tab-bridge)
into a directory you plan to keep:

```sh
mkdir -p "$HOME/firefox-tab-bridge"
cd "$HOME/firefox-tab-bridge"
npm install firefox-tab-bridge
cd node_modules/firefox-tab-bridge
node setup.mjs
```

<details>
<summary>Install from source instead</summary>

```sh
git clone https://github.com/omarhassanelesawy/firefox-tab-bridge.git
cd firefox-tab-bridge
npm ci
node setup.mjs
```

The source checkout also includes `node cli.mjs doctor`, which checks the
native host registration and connection to Firefox. To move an existing
registration to this checkout, run `node cli.mjs setup --repair`, then update the
MCP client to use the new path printed by setup.

</details>

In either case, `setup.mjs` registers the native host using the current
installation's absolute path. Keep the installation in place. If setup reports
`Existing file differs`, an earlier registration may still point to a
different installation. Use the existing installation if it still works.

### Load the Firefox add-on

In your existing Firefox window, open `about:debugging#/runtime/this-firefox`,
select **Load Temporary Add-on**, and choose `extension/manifest.json` from the
package directory (for the npm install above, that's
`~/firefox-tab-bridge/node_modules/firefox-tab-bridge/extension/manifest.json`).
The add-on is unsigned, so Firefox removes it when it quits. Reload it after
restarting Firefox.

## Connect your AI agent

- [GitHub Copilot CLI](#github-copilot-cli)
- [GitHub Copilot in VS Code](#github-copilot-in-vs-code)
- [OpenAI Codex](#openai-codex)
- [Claude Code](#claude-code)
- [OpenCode](#opencode)
- [Gemini CLI](#gemini-cli)
- [Cursor](#cursor)

The agent must run the MCP server on the same machine and under the same user
account as Firefox. This bridge uses local stdio; cloud-hosted agents cannot use
it directly.

For the CLI examples below, set these variables in the same terminal, from the
directory containing `setup.mjs`:

```sh
NODE_BIN="$(node -p 'process.execPath')"
BRIDGE_MCP="$(pwd -P)/mcp.mjs"
```

For GUI setup, use the corresponding absolute paths printed in the final line
of `node setup.mjs`.

### GitHub Copilot CLI

```sh
copilot mcp add firefox-tab-bridge -- "$NODE_BIN" "$BRIDGE_MCP"
copilot mcp list
```

### GitHub Copilot in VS Code

1. In a local VS Code window, open the Command Palette and run **MCP: Add Server**.
2. Choose **Command (stdio)**. Enter the absolute path to Node followed by the
   absolute path to `mcp.mjs`, quoting each path:
   `"/absolute/path/to/node" "/absolute/path/to/firefox-tab-bridge/mcp.mjs"`.
3. Set the server ID to `firefox-tab-bridge` and choose the user-level
   configuration. Open Copilot Chat and select **Agent** mode. If prompted,
   review and trust the server to enable its tools.

### OpenAI Codex

```sh
codex mcp add firefox-tab-bridge -- "$NODE_BIN" "$BRIDGE_MCP"
codex mcp list
```

This also configures the Codex IDE extension when it uses the same local Codex
configuration.

### Claude Code

```sh
claude mcp add --transport stdio --scope user firefox-tab-bridge -- "$NODE_BIN" "$BRIDGE_MCP"
claude mcp list
```

### OpenCode

Run the command printed by `node setup.mjs`, or use:

```sh
opencode mcp add firefox-tab-bridge --global -- "$NODE_BIN" "$BRIDGE_MCP"
opencode mcp list
```

### Gemini CLI

```sh
gemini mcp add --scope user --transport stdio firefox-tab-bridge "$NODE_BIN" "$BRIDGE_MCP"
gemini mcp list
```

### Cursor

Create or edit `~/.cursor/mcp.json`. Replace both example paths with your
absolute paths. If `mcpServers` already exists, add the `firefox-tab-bridge`
entry to it.

```json
{
  "mcpServers": {
    "firefox-tab-bridge": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/firefox-tab-bridge/mcp.mjs"]
    }
  }
}
```

For another local MCP client, use the `stdio` transport, the absolute Node path
as the command, and the absolute `mcp.mjs` path as its only argument.

## Share a tab

On the page you want to share, click **Tab Bridge MCP** in Firefox’s Extensions
menu (named **Firefox Tab Bridge** in the npm `0.1.0` add-on). Pin it to the
toolbar to see the **ON** badge. Click again to stop sharing that tab. Start a
new agent session after adding the server and ask:

> Use the `firefox-tab-bridge` MCP to list my shared Firefox tabs and summarize the
> page I shared.

If no tabs appear, check that the add-on is loaded and that you clicked it on
the page you want to share. A connected MCP server does not share tabs by itself.

The MCP can also click, fill ordinary text fields, and navigate within the same
site. Firefox ends sharing whenever the tab loads a new document, even on the
same site; click the add-on again to share the new page. Unshared tabs, private
windows, Firefox internal pages, and cross-origin frames are out of scope.
Snapshots include visible same-origin frames, and their control IDs work with
the same click and fill tools. Use Firefox directly for file selection,
passwords, and other sign-in steps.

### Automatically share related links

In Firefox’s Add-ons Manager, open **Tab Bridge MCP → Preferences** and enable
automatic sharing. Firefox asks for optional access to HTTP and HTTPS sites.
The agent can then use `browser_open_links` with up to five link IDs marked
`openable` in the latest snapshot. The links open in background tabs in the
source tab’s window and container, and the source stays open and shared.

This applies to both same-site and cross-site links. A new tab that lands at a
different URL remains unshared, as do tabs opened by you or by a website.
Loading another document ends sharing as before. Turn off automatic sharing in
Preferences to revoke the optional permission and stop sharing automatically
shared tabs.

### Find and use page controls

- `browser_snapshot` lists rendered controls, including common menu and tree
  items and custom pointer-styled navigation rows. A row can have an ID even
  when it is below the fold in a scrollable sidebar. Page text may include
  headings or labels that have no action. If a control is missing and
  `elementsTruncated` is true, take another snapshot with `control_label`
  (a case-insensitive substring) and use the new ID.
- `browser_click` confirms that the click was dispatched. After switching tabs
  in a page or paginating a table, the new page number or empty-state message
  can appear before the rows update. Use `browser_wait_for_text` with
  `state: "present"` or `"absent"` and text that identifies a row or a loading
  indicator. It checks snapshot text and returns a fresh snapshot when the
  condition matches, or reports a timeout (4 seconds by default). When waiting
  for a loading indicator to disappear, first verify that it appeared. An
  absence check cannot confirm missing text if the snapshot text was truncated.
- For a native single-select menu, use `browser_select` with the control ID and
  an `option_index` from that snapshot. If `optionsTruncated` is true, filter the
  snapshot to that control to give it the full option budget. For a custom
  combobox, click it, take a fresh snapshot, and click the rendered option.

## How it connects

The add-on uses Firefox Native Messaging to reach a local host. The MCP server
connects to that host through a user-private Unix socket, with no network listener.
Shared page content is available to your MCP client and may be sent to its model
provider. See the [privacy policy](PRIVACY.md) for exactly what is shared and how
to stop sharing.

See [Releasing Firefox Tab Bridge](RELEASING.md) for the npm, Firefox Add-ons, and
GitHub release checklist.

## License

[Apache 2.0](LICENSE). The project grew out of an experiment alongside
[Munim Computer Use](https://github.com/munimtechnologies/munim-computer-use)
and runs independently of it.
