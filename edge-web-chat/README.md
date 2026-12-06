# Claudian Web Chat

1. Build the Claudian fork and load it in Obsidian.
2. In Edge, open `edge://extensions`, enable Developer mode, and load this directory as an unpacked extension.
3. In Obsidian, open **Settings → Claudian → Providers → Web Chat**. Click **Copy pairing code** and paste the code into the Claudian extension popup in the Edge profile where ChatGPT is signed in.
4. Open a ChatGPT conversation in Edge and click **Check connection** in the provider settings. In the right-hand Claudian panel, open the mode menu beside the composer and select **Web Chat**. One connected conversation loads automatically, or choose from the open conversations using the history button.

## Use one extension with Zotero

Run `node edge-web-chat/build-zotero-bridge.mjs <Sync-for-Zotero-0.0.19-extension-directory> <new-output-directory>` from the Claudian checkout. In Edge, replace the original unpacked extension with the generated folder or copy the generated files into the original unpacked folder after backing it up. Reload the combined extension and refresh open ChatGPT tabs. The popup retains the Zotero indicators and adds a Claudian pairing field. Use a single copy of the extension to avoid competing browser controls.

The same panel can send a new turn, edit the latest question, copy Markdown, save a reply or a turn, and export the visible transcript. Right-click a reply's save button to save just the answer. For a new thread, start it in ChatGPT and then load its conversation URL. Pair again after restarting Obsidian or Edge.

Use **Insert note context** to select an open Markdown note. The editor selection, or the whole note when there is no selection, appears in the draft for review before sending.

Notes follow Obsidian's default location for new notes. **Import Ophel export** accepts `.md` and `.zip`. ZIP imports retain the package's directory structure and attachments in a new folder so relative links still resolve.

The bridge connects only to the local Obsidian process. It operates against the visible ChatGPT page, so changes to the website can affect message capture or editing. Check the original thread before resending after an unconfirmed result.
