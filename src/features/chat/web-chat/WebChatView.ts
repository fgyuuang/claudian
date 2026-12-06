import { type App, type Component, MarkdownView, Menu, Notice, setIcon } from 'obsidian';

import { formatObsidianPrompt, OBSIDIAN_PROMPTS } from '@/features/chat/composer/ObsidianPrompts';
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

export class WebChatView {
  #renderer?: MarkdownContentRenderer;
  #address?: HTMLInputElement;
  #restoredThread = '';
  #thread = '';
  #turns: Turn[] = [];
  #busy = false;
  #editId: string | null = null;
  #revision = 0;
  #refreshTimer?: number;

  constructor(
    private readonly app: App,
    private readonly component: Component,
    private readonly bridge: WebChatBridge,
    private readonly settings: () => void,
    private readonly chinese: boolean,
    private readonly openModeMenu: (button: HTMLElement) => void,
  ) {}

  get thread(): string {
    return this.#thread || this.#restoredThread;
  }

  restoreThread(state: unknown): void {
    if (this.#thread || !state || typeof state !== 'object' || !('thread' in state) || typeof state.thread !== 'string') return;
    this.#restoredThread = parseChatThread(state.thread) ?? '';
    if (this.#address) this.#address.value = this.#restoredThread;
  }

  private label(english: string, chinese: string): string {
    return this.chinese ? chinese : english;
  }

  async mount(root: HTMLElement): Promise<void> {
    root.empty();
    root.addClass('claudian-web-chat');
    const threadRow = root.createDiv({ cls: 'claudian-web-chat-controls' });
    const address = threadRow.createEl('input', {
      type: 'url', attr: { 'aria-label': 'Conversation URL' },
    });
    address.hidden = true;
    address.value = this.#thread || this.#restoredThread;
    this.#address = address;
    const transcript = root.createDiv({ cls: 'claudian-web-chat-transcript' });
    this.#renderer = new MarkdownContentRenderer(this.app, this.component, transcript, () => '', () => undefined);
    const setup = transcript.createDiv({ cls: 'claudian-web-chat-setup' });
    const footer = root.createDiv({ cls: 'claudian-web-chat-footer' });
    const quick = footer.createDiv({ cls: 'claudian-web-chat-prompts' });
    const input = footer.createDiv({ cls: 'claudian-web-chat-input' });
    const modeRow = input.createDiv({ cls: 'claudian-composer-mode-row' });
    const mode = modeRow.createEl('button', {
      cls: 'claudian-composer-mode',
      attr: { type: 'button', 'aria-label': this.label('Chat mode', '聊天模式'), 'aria-haspopup': 'menu' },
    });
    const connection = mode.createSpan({ cls: 'claudian-web-chat-connection', attr: { 'aria-hidden': 'true' } });
    mode.createSpan({ text: 'Web Chat' });
    setIcon(mode.createSpan(), 'chevron-down');
    mode.addEventListener('click', () => this.openModeMenu(mode));
    const composer = input.createEl('textarea', {
      attr: { 'aria-label': this.label('Message', '消息'), rows: '3', placeholder: this.label('Ask about your notes…', '就当前笔记或选段提问…') },
    });
    const toolbar = input.createDiv({ cls: 'claudian-web-chat-controls' });
    const status = root.createDiv({ attr: { role: 'status', 'aria-live': 'polite' } });
    const button = (parent: HTMLElement, label: string, icon: string, action: () => unknown) => {
      const el = parent.createEl('button', { attr: { type: 'button', 'aria-label': label } });
      setIcon(el, icon);
      el.addEventListener('click', () => { void action(); });
      return el;
    };
    const openBrowser = (url: string) => window.open(url);
    button(threadRow, this.label('New ChatGPT conversation', '新建 ChatGPT 对话'), 'plus', () => openBrowser('https://chatgpt.com/'));
    const refresh = button(threadRow, this.label('Refresh conversation', '刷新对话'), 'refresh-cw', () => update('read'));
    button(threadRow, this.label('Choose an open conversation', '选择已打开的对话'), 'history', () => {
      const threads = this.bridge.availableThreads();
      const menu = new Menu();
      for (const [index, url] of threads.entries()) {
        menu.addItem(item => item.setTitle(`${this.label('Open chat', '已打开的对话')} ${index + 1} · ${url.slice(-8)}`)
          .onClick(() => { address.value = url; void update('read'); }));
      }
      menu.addItem(item => item.setTitle(this.label('Enter conversation URL', '手动输入对话链接'))
        .onClick(() => { address.hidden = false; address.focus(); }));
      const rect = threadRow.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom });
    });
    button(threadRow, this.label('Open conversation in browser', '在浏览器打开'), 'external-link', () => {
      openBrowser(parseChatThread(address.value) ?? 'https://chatgpt.com/');
    });
    button(threadRow, this.label('Web Chat provider settings', 'Web Chat 供应商设置'), 'sliders-horizontal', this.settings);
    for (const { label, prompt } of OBSIDIAN_PROMPTS) {
      const [zh, en] = label.split(' / ');
      const chip = quick.createEl('button', { text: this.label(en, zh), attr: { type: 'button' } });
      chip.addEventListener('click', () => {
        if (this.#busy) return;
        composer.value += `${composer.value.trim() ? '\n\n' : ''}${formatObsidianPrompt(prompt)}`;
        composer.focus();
      });
    }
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
      const explicit = parseChatThread(address.value);
      const threads = this.bridge.availableThreads();
      const ready = !!this.#thread && explicit === this.#thread
        && threads.includes(this.#thread);
      connection.toggleClass('is-connected', threads.length > 0);
      mode.setAttribute('aria-description', threads.length ? this.label('Connected', '已连接') : this.label('Offline', '未连接'));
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
      if (!this.#turns.length) transcript.appendChild(setup);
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
    toolbar.createSpan({ cls: 'claudian-web-chat-model', text: 'web/chatgpt.com' });
    toolbar.appendChild(send);
    button(threadRow, this.label('Export conversation', '导出对话'), 'download', () => exportChat());
    const importFile = toolbar.createEl('input', { type: 'file', attr: { accept: '.md,.zip' } });
    importFile.hidden = true;
    button(threadRow, this.label('Import Ophel export', '导入 Ophel'), 'file-up', () => importFile.click());
    importFile.addEventListener('change', () => {
      const file = importFile.files?.[0];
      importFile.value = '';
      if (!file || !/\.(?:md|zip)$/i.test(file.name)) return;
      void importOphelExport(this.app, file).catch((error: unknown) => new Notice(String(error)));
    });
    button(threadRow, this.label('Save a turn', '保存一轮为笔记'), 'file-plus', () => {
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
      const threads = this.bridge.availableThreads();
      const thread = parseChatThread(address.value) ?? (threads.length === 1 ? threads[0] : null);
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
      const threadChanged = thread !== this.#thread;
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
        address.hidden = true;
        if (threadChanged) this.#editId = null;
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
    setup.createEl('p', { text: this.label('Connect a ChatGPT tab to start.', '连接一个 ChatGPT 标签页。') });
    const setupButton = setup.createEl('button', { text: this.label('Set up Web Chat', '配置 Web Chat'), attr: { type: 'button' } });
    setupButton.addEventListener('click', this.settings);
    address.addEventListener('keydown', event => {
      if (event.key === 'Enter') void update('read');
    });
    let autoLoaded = '';
    const refreshConnection = () => {
      syncControls();
      const threads = this.bridge.availableThreads();
      const explicit = parseChatThread(address.value);
      const candidate = explicit && threads.includes(explicit) ? explicit
        : !address.value && threads.length === 1 ? threads[0] : '';
      if (!root.hidden && !this.#busy && !this.#thread && candidate && candidate !== autoLoaded) {
        autoLoaded = candidate;
        void update('read');
      }
    };
    this.#refreshTimer = window.setInterval(refreshConnection, 1000);
    syncControls();
    await render();
  }

  dispose(): void {
    if (this.#refreshTimer !== undefined) window.clearInterval(this.#refreshTimer);
    this.#refreshTimer = undefined;
    this.#revision++;
    this.#busy = false;
    this.#editId = null;
    this.#address = undefined;
    this.#renderer?.dispose();
    this.#renderer = undefined;
  }
}
