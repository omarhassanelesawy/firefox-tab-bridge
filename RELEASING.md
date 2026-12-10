# Releasing Firefox Tab Bridge

| Destination | Artifact | Verify after publication |
| --- | --- | --- |
| [npm](https://www.npmjs.com/package/firefox-tab-bridge) | `firefox-tab-bridge` tarball: native host, CLI, MCP server, and add-on source | The registry serves the intended version and `latest` points to the intended stable release. Install from npm in a clean directory and run setup. |
| [Firefox Add-ons (AMO)](https://addons.mozilla.org/developers/) | Firefox add-on ZIP for review and signing. Keep the add-on ID `opencode-firefox-session@localhost` so the native host accepts it. | Check the submission status. After approval, install the signed version from the intended distribution channel and verify bridge setup, consent, and tab sharing. |
| [GitHub](https://github.com/omarhassanelesawy/firefox-tab-bridge) | Source, version tag, and release notes. Attach a signed XPI here only if it is intentionally self-distributed. | Check that CI is green, the release points to the tested commit, and all links or attachments work. |

The MCP client setup instructions in the README are integration instructions.
There is no separate registry publication configured for them. If a new
distribution channel is adopted, add it to this table and the checks below.

## Prepare and verify

1. Set the same version in `package.json`, the root entries in
   `package-lock.json`, and `extension/manifest.json`. The MCP server reads its
   version from `package.json`. Check the npm version history and the AMO
   developer listing before choosing a version. Published versions cannot be
   reused as a new release.
2. From the exact source checkout to release, run `npm ci` and `npm test`.
   Run `FIREFOX_BIN=/path/to/firefox npm test` for the headless Firefox test
   (the executable on macOS is inside `Firefox.app/Contents/MacOS/`).
3. Build and inspect the two artifacts. Use a fresh directory outside the
   checkout for `RELEASE_DIR`.

   ```sh
   npm pack --dry-run
   npm pack --pack-destination "$RELEASE_DIR"
   npx --yes web-ext@10.9.0 lint --source-dir extension
   npx --yes web-ext@10.9.0 build --source-dir extension --artifacts-dir "$RELEASE_DIR"
   ```

4. In a test Firefox profile, install the packed npm tarball into a persistent
   test directory and run `npx firefox-tab-bridge setup`. Load its packaged
   `extension/manifest.json` temporarily and connect the MCP server it
   installed. Share a test tab and check snapshot, click, select, and waiting
   for new rows. Verify that stopping sharing and a new document load both
   revoke access. Reproduce any release-blocking customer workflow with the
   candidate add-on where test access is available.

## Publish

1. Push the release commit and check GitHub Actions before submitting the
   artifacts. Keep release notes from that same commit.
2. Submit the add-on ZIP in [Manage My Submissions](https://addons.mozilla.org/developers/).
   Find any existing submission by add-on ID and upload a new version there.
   If this is the first submission, choose whether it is listed on AMO or
   self-distributed as a signed XPI. Provide the privacy policy, describe the
   native host setup required for review, and supply source if requested. The
   bridge is for desktop Firefox on macOS and Linux.
   Record the review status and verify installation once approved. An unsigned
   build ZIP is for review or temporary testing, not a permanent Firefox install.
3. Publish the tested npm tarball using a maintainer account with access to the
   package. Confirm the target is the public npm registry. For a stable release:

   ```sh
   npm publish "$RELEASE_DIR/firefox-tab-bridge-<version>.tgz" --access public --registry=https://registry.npmjs.org/
   npm view firefox-tab-bridge version dist-tags --registry=https://registry.npmjs.org/
   ```

   If AMO review is pending, either wait for approval or make the temporary
   add-on installation path explicit in the release notes; don’t describe the
   version as available from AMO yet.
4. Create the GitHub release for tag `v<version>` on the exact tested commit.
   Link to npm and the AMO listing when available; for self-distribution, attach
   the verified signed XPI. Keep the changelog and install instructions aligned
   with the artifacts users can actually install.

Record the version, tested commit, npm URL, AMO URL or submission status, and
GitHub release URL. A source push alone does not publish either package.
