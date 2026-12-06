import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [sourcePath, outputPath] = process.argv.slice(2);
if (!sourcePath || !outputPath) {
  throw new Error('Usage: node build-zotero-bridge.mjs <Sync for Zotero extension directory> <new output directory>');
}
const source = resolve(sourcePath);
const output = resolve(outputPath);
const here = fileURLToPath(new URL('.', import.meta.url));
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
if (manifest.name !== 'Sync for Zotero' || manifest.version !== '0.0.19'
  || manifest.background?.service_worker !== 'background.js') {
  throw new Error('Expected Sync for Zotero 0.0.19.');
}
const originalWorker = await readFile(join(source, 'background.js'), 'utf8');
const originalPopup = await readFile(join(source, 'popup.html'), 'utf8');
let worker = '';
for (const name of ['pollForCommand', 'pollForQuery']) {
  const declaration = `async function ${name}() {`;
  const original = `async function ${name}ForZotero() {`;
  if (!originalWorker.includes(declaration)) throw new Error(`Missing Zotero worker entry: ${name}`);
  worker += `
async function ${name}() {
  if (claudianOwnsBrowser()) return;
  zoteroAdmissions++;
  try {
    await ${name}ForZotero();
  } finally {
    zoteroAdmissions--;
  }
}
`;
}
const patchedWorker = originalWorker
  .replace('async function pollForCommand() {', 'async function pollForCommandForZotero() {')
  .replace('async function pollForQuery() {', 'async function pollForQueryForZotero() {');
const popup = originalPopup.replace('</body>', `
  <div class="section-label">Claudian Web Chat</div>
  <form>
    <label for="code">Claudian pairing code</label>
    <input id="code" type="password" autocomplete="off" required>
    <button type="submit">Pair</button>
    <button type="button" id="disconnect">Disconnect Claudian</button>
    <output aria-live="polite"></output>
  </form>
  <script src="claudian-pair.js"></script>
</body>`);
if (popup === originalPopup) throw new Error('Missing Zotero popup body.');
manifest.version_name = '0.0.19 + Claudian';
manifest.description = 'Connect Zotero and Obsidian Claudian to browser chats';
manifest.content_scripts.push({
  matches: ['https://chatgpt.com/*', 'https://chat.deepseek.com/*', 'https://gemini.google.com/*'],
  js: ['claudian-chatgpt.js'], run_at: 'document_idle',
});

// An exclusive directory ensures the original unpacked extension stays available for rollback.
await mkdir(output);
await cp(source, output, { recursive: true });
await cp(join(here, 'bridge.js'), join(output, 'claudian-bridge.js'));
await cp(join(here, 'chatgpt.js'), join(output, 'claudian-chatgpt.js'));
await cp(join(here, 'pair.js'), join(output, 'claudian-pair.js'));
await writeFile(join(output, 'background.js'), `importScripts("claudian-bridge.js");\nlet zoteroAdmissions = 0;\n${patchedWorker}\n${worker}\nzoteroOwnsBrowser = () => zoteroAdmissions > 0 || pipelineRunning;\n`);
await writeFile(join(output, 'popup.html'), popup);
await writeFile(join(output, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(output);
