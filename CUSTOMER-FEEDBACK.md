# Customer feedback: a visible sidebar item could not be clicked

**Reported:** 2026-12-10 · **Severity:** Blocks a read-only QA workflow through the bridge

**Environment:** OpenCode using Firefox Tab Bridge MCP, Firefox 161.0.1 on macOS 27.2.1. The local checkout declares bridge/add-on version 0.2.0; the loaded add-on version was not independently verified.

## What I was trying to do

I shared my signed-in Firefox tab so the agent could find a booking table with unit-delivery statuses. The bridge listed the tab and read the page successfully. It even found the right sidebar label, **Units Delivery Service**, but it could not click it. I expected the agent to get from the page I shared to the table without handing navigation back to me or using desktop automation.

This mattered because the missing action was the entry point to the entire workflow. Once the agent opened that menu item through macOS desktop automation, the bridge could click the **Start** button and the table tabs normally. Reusing the existing signed-in session worked well; the problem was getting through one ordinary navigation control.

## Reproduce the blocker

1. In Sakani Partners STG, sign in as a Real Estate Developer and open **Projects** under **Project & Units Progress**. Share that Firefox tab using the add-on.
2. Call `browser_list_tabs`, then call `browser_snapshot` on the shared Partners tab. Look for **Units Delivery Service** in the left sidebar. The label was in the snapshot even though the sidebar needed scrolling to bring the item inside the Firefox viewport for a manual click.
3. Compare the text with the returned `elements`. A fresh snapshot still had the label in `text` and no associated entry in `elements`. `browser_click` requires an element ID, so there was no valid call to make for this item.
4. In Firefox, scroll the sidebar if necessary and click **Units Delivery Service**. The service page opens. From another snapshot, use the **Start** button under **Units ready for delivery**. The bridge can then read **Unit listing** and click its **Delivered units** tab.

Sanitized excerpt from step 3 (filtered to the relevant label):

```json
{
  "matchingText": ["Units Delivery Service"],
  "matchingElements": []
}
```

**Expected:** A real, enabled sidebar navigation control in a shared tab has a descriptive label and an actionable ID, or the bridge provides a supported way to bring the control into view and identify it. Static text with the same label should not become clickable.

**Actual:** The control was discoverable as text only. There was no missing-target diagnostic, scroll operation, or other bridge action that could reach it. The agent asked me to click, then used desktop automation for that one step. The click opened the expected page; it did not change a booking.

## Where I would look first

In this checkout, [`extension/tab.js`](extension/tab.js) collects body text separately from `elements`. Its selector recognizes native controls and a short list of ARIA roles, but not roles such as `menuitem` or `treeitem`. [`mcp.mjs`](mcp.mjs) accepts only an ID from the latest snapshot for clicks. A custom sidebar component outside that selector would explain the symptom. I did not inspect the live DOM, so the actual tag, role, and handler are unknown. Please check the component markup, viewport behavior, and snapshot limits before choosing a fix.

## Secondary observations

| Observation | Why it matters | Suggested follow-up |
|---|---|---|
| After a successful pagination click, a fresh snapshot showed the next page range while the table still contained the previous page's rows. The immediate tab-switch snapshot also briefly showed zero records where a later snapshot showed a populated list. | A QA agent could count duplicate rows or report an empty result. `{ "ok": true }` confirms click dispatch, not that new data has loaded. | Document the distinction and consider a bounded way to wait for an observable condition, such as rows changing or a loading indicator clearing. Test with delayed list updates. |
| Clicking the **Items per page** combobox returned success, but the next snapshot contained no selectable options, and the MCP exposed no select action. | The agent could not change page size through the bridge and had to use pagination. | Reproduce with both a native `<select>` and a custom popup. Provide a supported way to read and choose ordinary options, or explain the limitation clearly. |

## What would make this resolved for me

- From the shared Projects page, the agent can open **Units Delivery Service** using only bridge tools and verify the destination with a fresh snapshot. The same path works when the item initially needs sidebar scrolling.
- A regression test covers the actual control pattern found in the live DOM, plus a nearby non-interactive label that must not receive a click target. Existing buttons, links, and tabs still work.
- The fix stays within the current shared-tab permissions. I should not need to grant desktop automation access or share another tab just to reach a sidebar item.

The primary issue can be investigated independently of the pagination and select follow-ups. This report omits account details, booking records, and raw page snapshots.
