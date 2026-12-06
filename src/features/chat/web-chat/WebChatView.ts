import { ItemView, MarkdownView, Menu, Notice, setIcon, type ViewStateResult, type WorkspaceLeaf } from 'obsidian';

import { addObsidianPromptMenu } from '@/features/chat/composer/ObsidianPrompts';
import { importOphelExport } from '@/features/chat/notes/importOphelExport';
import { saveChatNote } from '@/features/chat/notes/saveChatNote';
import { MarkdownContentRenderer } from '@/features/chat/rendering/markdown/MarkdownContentRenderer';
import { parseChatThread, type WebChatBridge, type WebCommand, type WebMessage } from '@/features/chat/web-chat/WebChatBridge';
import { webMessageMarkdown } from '@/features/chat/web-chat/webMarkdown';

export const WEB_CHAT_VIEW = 'claudian-web-chat';

interface Turn {
  id: string;
  role: WebMessage['role'];
  text: string;
}

export class WebChatView extends ItemView {
  #renderer?: MarkdownContentRenderer;
  #address?: HTMLInputElement;
  #restoredThread = '';
  #thread = '';
  #turns: Turn[] = [];
  #busy = false;
  #editId: string | null = null;
  #revision = 0;

  constructor(leaf: WorkspaceLeaf, private readonly bridge: WebChatBridge) {
    super(leaf);
  }

  getViewType(): string { return WEB_CHAT_VIEW; }
  getDisplayText(): string { return 'Claudian web chat'; }
  getIcon(): string { return 'messages-square'; }
  getState(): Record<string, unknown> {
    return { ...super.getState(), thread: this.#thread || this.#restoredThread };
  }

  async setState(state: unknown, result: ViewStateResult): Promise<void> {
    await super.setState(state, result);
    if (this.#thread || !state || typeof state !== 'object' || !('thread' in state) || typeof state.thread !== 'string') return;
    this.#restoredThread = parseChatThread(state.thread) ?? '';
    if (this.#address) this.#address.value = this.#restoredThread;
  }

  protected async onOpen(): Promise<void> {
    const root = this.contentEl;
    root.empty();
    root.addClass('claudian-web-chat');
    const threadRow = root.createDiv({ cls: 'claudian-web-chat-controls' });
    const address = threadRow.createEl('input', {
      type: 'url', attr: { 'aria-label': 'Conversation URL' },
    });
    address.value = this.#thread || this.#restoredThread;
    this.#address = address;
    const transcript = root.createDiv({ cls: 'claudian-web-chat-transcript' });
    this.#renderer = new MarkdownContentRenderer(this.app, this, transcript, () => '', () => undefined);
    const composer = root.createEl('textarea', { attr: { 'aria-label': 'Message', rows: '3' } });
    const toolbar = root.createDiv({ cls: 'claudian-web-chat-controls' });
    const status = root.createDiv({ attr: { role: 'status', 'aria-live': 'polite' } });
    const button = (parent: HTMLElement, label: string, icon: string, action: () => unknown) => {
      const el = parent.createEl('button', { attr: { type: 'button', 'aria-label': label } });
      setIcon(el, icon);
      el.addEventListener('click', () => { void action(); });
      return el;
    };
    const refresh = button(threadRow, 'Load or refresh conversation', 'refresh-cw', () => update('read'));
    button(threadRow, 'Open conversation in Edge', 'external-link', () => {
      const url = parseChatThread(address.value);
      if (url) window.open(url);
      else new Notice('Enter the conversation URL.');
    });
    button(threadRow, 'Copy Edge pairing code', 'link', async () => {
      try {
        await navigator.clipboard.writeText(await this.bridge.pairingCode());
        new Notice('Pairing code copied.');
      } catch (error) {
        status.setText(String(error));
      }
    });
    addObsidianPromptMenu(toolbar, prompt => {
      if (this.#busy) return;
      composer.value += `${composer.value.trim() ? '\n\n' : ''}${prompt}`;
      composer.focus();
    });
    button(toolbar, 'Insert note context', 'paperclip', () => {
      if (this.#busy) return;
      const workspace = this.app.workspace;
      const menu = new Menu();
      for (const leaf of workspace.getLeavesOfType('markdown')) {
        if (!(leaf.view instanceof MarkdownView) || !leaf.view.file) continue;
        const { editor, file } = leaf.view;
        menu.addItem(item => item.setTitle(file.path).onClick(() => {
          if (this.#busy) return;
          const selection = editor.getSelection();
          const note = selection || editor.getValue();
          const context = `Source: [[${file.path}]] (${selection ? 'selected passage' : 'open note'})\n\n${note}`;
          composer.value += `${composer.value.trim() ? '\n\n' : ''}${context}`;
          composer.focus();
        }));
      }
      if (!workspace.getLeavesOfType('markdown').length) {
        status.setText('Open a Markdown note to insert its context.');
        return;
      }
      const rect = toolbar.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.top });
    });
    const send = button(toolbar, 'Send message', 'send', () => update(this.#editId ? 'edit' : 'send'));
    const cancel = button(toolbar, 'Cancel edit', 'x', () => {
      if (this.#busy) return;
      this.#editId = null;
      composer.value = '';
      syncControls();
      status.setText('');
    });

    const syncControls = () => {
      const ready = parseChatThread(address.value) === this.#thread;
      refresh.disabled = this.#busy;
      address.disabled = this.#busy;
      send.disabled = this.#busy || !ready;
      composer.disabled = this.#busy;
      cancel.hidden = !this.#editId;
      send.setAttribute('aria-label', this.#editId ? 'Send edited question' : 'Send message');
    };
    address.addEventListener('input', syncControls);
    composer.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !send.disabled) {
        event.preventDefault();
        send.click();
      }
    });

    const render = async () => {
      const renderer = this.#renderer;
      if (!renderer) return;
      renderer.release();
      transcript.empty();
      const latest = [...this.#turns].reverse().find(turn => turn.role === 'user');
      let previous: Turn | undefined;
      for (const turn of this.#turns) {
        const section = transcript.createEl('section', { cls: 'claudian-web-chat-turn' });
        section.createEl('strong', { text: turn.role === 'user' ? 'You' : 'ChatGPT' });
        const actions = section.createDiv({ cls: 'claudian-web-chat-controls' });
        button(actions, 'Copy as Markdown', 'copy', async () => {
          try { await navigator.clipboard.writeText(turn.text); }
          catch { new Notice('Could not copy this message.'); }
        });
        if (turn === latest) {
          button(actions, 'Edit latest question', 'pencil', () => {
            if (this.#busy || parseChatThread(address.value) !== this.#thread) return;
            if (composer.value.trim() && !this.#editId) {
              new Notice('Keep or clear the current draft before editing a sent question.');
              return;
            }
            this.#editId = turn.id;
            composer.value = turn.text;
            composer.focus();
            status.setText('Editing the latest question.');
            syncControls();
          });
        }
        if (turn.role === 'assistant' && turn.text) {
          const source = this.#thread;
          const question = previous?.text;
          const save = async (prompt?: string) => {
            try { await saveChatNote(this.app, turn.text, prompt, source); }
            catch (error) { new Notice(String(error)); }
          };
          const saveButton = button(actions, 'Save as note', 'file-plus', () => save(question));
          saveButton.addEventListener('contextmenu', event => {
            event.preventDefault();
            new Menu()
              .addItem(item => item.setTitle('Save reply only').onClick(() => { void save(); }))
              .showAtMouseEvent(event);
          });
        }
        if (turn.role === 'user') previous = turn;
        await renderer.render(section.createDiv(), turn.text);
      }
    };

    const exportChat = async (selection?: Turn[]) => {
      const turns = selection ?? this.#turns;
      if (!turns.length) return;
      try {
        await saveChatNote(this.app, turns.map(turn => `## ${turn.role === 'user' ? 'You' : 'ChatGPT'}\n\n${turn.text}`).join('\n\n'), undefined, this.#thread);
      } catch (error) { new Notice(String(error)); }
    };
    button(toolbar, 'Export conversation', 'download', () => exportChat());
    const importFile = toolbar.createEl('input', { type: 'file', attr: { accept: '.md,.zip' } });
    importFile.hidden = true;
    button(toolbar, 'Import Ophel export', 'file-up', () => importFile.click());
    importFile.addEventListener('change', () => {
      const file = importFile.files?.[0];
      importFile.value = '';
      if (!file || !/\.(?:md|zip)$/i.test(file.name)) return;
      void importOphelExport(this.app, file).catch((error: unknown) => new Notice(String(error)));
    });
    button(toolbar, 'Save a turn', 'file-plus', () => {
      const menu = new Menu();
      for (const [index, turn] of this.#turns.entries()) {
        if (turn.role !== 'user') continue;
        const next = this.#turns[index + 1];
        menu.addItem(item => item.setTitle(turn.text.slice(0, 64)).onClick(() => {
          void exportChat(next?.role === 'assistant' ? [turn, next] : [turn]);
        }));
      }
      const rect = toolbar.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.top });
    });

    const update = async (kind: WebCommand['kind']) => {
      const thread = parseChatThread(address.value);
      if (!thread) {
        status.setText('Enter the conversation URL.');
        return;
      }
      if (this.#busy || (kind !== 'read' && thread !== this.#thread)) return;
      if (kind === 'read' && thread !== this.#thread && this.#editId) {
        status.setText('Cancel or submit the edit before switching conversations.');
        return;
      }
      const text = composer.value.trim();
      if (kind !== 'read' && !text) return;
      const tail = this.#turns[this.#turns.length - 1]?.id ?? '';
      const target = this.#editId;
      const command: WebCommand = kind === 'read' ? { kind }
        : kind === 'edit' && target ? { kind, target, tail, text } : { kind: 'send', tail, text };
      const revision = this.#revision;
      this.#busy = true;
      syncControls();
      status.setText(kind === 'read' ? 'Reading conversation…' : 'Waiting for ChatGPT…');
      try {
        const result = await this.bridge.request(thread, command);
        if (revision !== this.#revision) return;
        this.#turns = result.map(turn => ({ id: turn.id, role: turn.role, text: webMessageMarkdown(root.ownerDocument, turn.html) }));
        if (command.kind !== 'read') {
          composer.value = '';
          this.#editId = null;
        }
        this.#thread = thread;
        address.value = thread;
        this.app.workspace.requestSaveLayout();
        await render();
        status.setText(`${result.length} visible messages loaded.`);
      } catch (error) {
        if (revision === this.#revision) status.setText(error instanceof Error ? error.message : String(error));
      } finally {
        if (revision === this.#revision) {
          this.#busy = false;
          syncControls();
        }
      }
    };
    syncControls();
    await render();
  }

  protected async onClose(): Promise<void> {
    this.#revision++;
    this.#busy = false;
    this.#editId = null;
    this.#address = undefined;
    this.#renderer?.dispose();
    this.#renderer = undefined;
  }
}
