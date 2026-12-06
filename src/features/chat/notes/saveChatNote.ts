import { type App, Notice, type TFile } from 'obsidian';

import { normalizeLatexMathDelimiters } from '@/utils/markdownMath';

export function formatChatNote(answer: string, prompt?: string, source?: string): string {
  const content = prompt?.trim()
    ? `## Question\n\n${prompt.trim()}\n\n## Answer\n\n${answer.trim()}`
    : answer.trim();
  const header = source ? `[Open original conversation](${source})\n\n` : '';
  return `${header}${normalizeLatexMathDelimiters(content)}\n`;
}

export async function saveChatNote(app: App, answer: string, prompt?: string, source?: string, name?: string): Promise<TFile> {
  const activeFile = app.workspace.getActiveFile();
  const folder = app.fileManager.getNewFileParent(activeFile?.path ?? '');
  const firstLine = (name || prompt?.trim() || answer.trim()).split(/\r?\n/, 1)[0] ?? '';
  const title = firstLine.replace(/[\\/:*?"<>|\p{Cc}#^[\]]/gu, ' ').trim()
    .slice(0, 64).replace(/[. ]+$/, '') || 'Chat note';
  const directory = folder.isRoot() ? '' : `${folder.path}/`;
  const stem = `${directory}Chat - ${title}`;
  let path = `${stem}.md`;
  for (let suffix = 2; app.vault.getAbstractFileByPath(path); suffix++) {
    path = `${stem} ${suffix}.md`;
  }
  const note = await app.vault.create(path, formatChatNote(answer, prompt, source));
  new Notice(`Saved ${note.path}`);
  await app.workspace.getLeaf('tab').openFile(note);
  return note;
}
