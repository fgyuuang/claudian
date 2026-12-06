import { unzipSync } from 'fflate';
import type { App, TFile } from 'obsidian';

import { normalizeLatexMathDelimiters } from '@/utils/markdownMath';

import { saveChatNote } from './saveChatNote';

const MAX_PACKAGE_BYTES = 128 * 1024 * 1024;

function validEntry(path: string): boolean {
  return path.split('/').every(segment => !!segment && segment !== '.' && segment !== '..'
    && !/[\\:*?"<>|\p{Cc}]/u.test(segment) && !/[. ]$/.test(segment)
    && !/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(segment));
}

export function readOphelPackage(bytes: Uint8Array): Record<string, Uint8Array> {
  let expandedSize = 0;
  const files = new Set<string>();
  return unzipSync(bytes, {
    filter: ({ name, originalSize }) => {
      if (name.endsWith('/')) return false;
      if (!validEntry(name) || files.has(name.toLowerCase())) {
        throw new Error(`Invalid or duplicate archive entry: ${name}`);
      }
      files.add(name.toLowerCase());
      expandedSize += originalSize;
      if (expandedSize > MAX_PACKAGE_BYTES || files.size > 1024) throw new Error('Archive exceeds import limits.');
      return true;
    },
  });
}

export async function importOphelExport(app: App, file: File): Promise<TFile> {
  if (file.size > MAX_PACKAGE_BYTES) throw new Error('File exceeds the 128 MiB import limit.');
  if (/\.md$/i.test(file.name)) return saveChatNote(app, await file.text(), undefined, undefined, file.name.slice(0, -3));
  const entries = Object.entries(readOphelPackage(new Uint8Array(await file.arrayBuffer())));
  entries.sort(([a], [b]) => Number(/\.md$/i.test(a)) - Number(/\.md$/i.test(b)));
  if (!entries.some(([name]) => /\.md$/i.test(name))) throw new Error('The ZIP contains no Markdown notes.');

  const parent = app.fileManager.getNewFileParent(app.workspace.getActiveFile()?.path ?? '');
  const name = file.name.slice(0, -4).replace(/[\\/:*?"<>|\p{Cc}]/gu, ' ').trim().slice(0, 70).replace(/[. ]+$/, '');
  const stem = `${parent.isRoot() ? '' : `${parent.path}/`}Ophel - ${name || 'Chat export'}`;
  let root = stem;
  for (let suffix = 2; app.vault.getAbstractFileByPath(root); suffix++) root = `${stem} ${suffix}`;
  const folders = new Set<string>([root]);
  await app.vault.createFolder(root);
  let note: TFile | undefined;
  for (const [entry, content] of entries) {
    const parts = entry.split('/');
    const filename = parts.pop();
    let directory = root;
    for (const part of parts) {
      directory += `/${part}`;
      if (folders.has(directory)) continue;
      await app.vault.createFolder(directory);
      folders.add(directory);
    }
    const path = `${directory}/${filename}`;
    if (/\.md$/i.test(path)) {
      const markdown = normalizeLatexMathDelimiters(new TextDecoder().decode(content));
      const created = await app.vault.create(path, markdown);
      note ??= created;
    } else {
      await app.vault.createBinary(path, new Uint8Array(content).buffer);
    }
  }
  if (!note) throw new Error('The ZIP contains no Markdown notes.');
  await app.workspace.getLeaf('tab').openFile(note);
  return note;
}
