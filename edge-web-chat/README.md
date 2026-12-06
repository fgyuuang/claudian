# Claudian Web Chat

1. Build the Claudian fork and load it in Obsidian.
2. In Edge, open `edge://extensions`, enable Developer mode, and load this directory as an unpacked extension.
3. Open Obsidian with Claudian enabled. The extension discovers the local bridge automatically. Its popup and Claudian's Web Chat panel both show the connection status.
4. At the bottom of the right-hand Claudian panel, open the model picker and select **Web chat**, then select ChatGPT, DeepSeek, or Gemini. After both apps show a connection, start typing and send. The bridge opens the website in Edge and links the new conversation when it has a reply. If the site requires a sign-in, sign in through Edge. The history button and the wide sidebar also list existing connected conversations.

Version 0.3.0 uses a fixed extension ID for automatic discovery. When upgrading from a version that used pairing codes, load the new extension and disable the old entry in Edge. One open vault at a time can host the local bridge.

## Use alongside Zotero

Keep the original Sync for Zotero and install Claudian Web Chat Bridge from its own `edge-web-chat` folder. When using both at the same time, use separate browser profiles to prevent both extensions from sending to the same conversation.

The same panel can send a new turn, copy Markdown, save a reply or a turn, and export the visible transcript. ChatGPT also supports editing the latest question. Right-click a reply's save button to save just the answer. Keep the browser conversation open to continue it from Claudian.

Use **Insert note context** to select an open Markdown note. The editor selection, or the whole note when there is no selection, appears in the draft for review before sending.

Notes follow Obsidian's default location for new notes. **Import Ophel export** accepts `.md` and `.zip`. ZIP imports retain the package's directory structure and attachments in a new folder so relative links still resolve.

The bridge connects to the local Obsidian process and operates against the open conversation page. Changes to a website can affect message capture or editing. Check the original thread before resending after an unconfirmed result.
