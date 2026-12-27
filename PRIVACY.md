# Firefox Tab Bridge privacy policy

Firefox Tab Bridge lets an AI agent interact with a Firefox tab after you click
the add-on on that tab. Sharing gives the local bridge access to the tab's
title and site origin, visible page text, and labels and state of page controls,
including those in visible frames from the same origin.
The agent can ask the bridge to click a control, fill an ordinary text field,
choose an option from a native single-select menu, or navigate within the
shared site. The add-on does not request access to Firefox's cookie store,
history, or password manager.

Automatic sharing is optional. Enabling it grants the extension Firefox host
access for HTTP and HTTPS sites. The bridge uses that access to share only tabs
it opens from links in an already shared tab that load the original destination.
Other tabs and tabs that land at a different URL remain unshared. Turning off
the option revokes this permission and ends automatic tab shares.

The add-on sends this data to the local native host using Firefox Native
Messaging. The host relays it through a private local socket to the MCP client
you configured. Firefox Tab Bridge has no telemetry or remote server and does
not write shared page contents to disk. Your MCP client and its model provider
may receive and retain shared content according to their own settings and
policies.

Click the add-on again to stop sharing the tab. Loading a new document,
closing the tab, or closing Firefox also ends sharing. This does not retract
content already received by the MCP client or its model provider. Private
windows and Firefox internal pages cannot be shared.

For privacy questions, contact the maintainer through the
[project repository](https://github.com/omarhassanelesawy/firefox-tab-bridge).
Do not include private page content in a public issue.
