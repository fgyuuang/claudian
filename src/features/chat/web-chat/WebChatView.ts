import { type App, type Component, MarkdownView, Menu, Notice, setIcon, setTooltip } from 'obsidian';

import { formatObsidianPrompt, OBSIDIAN_PROMPTS } from '@/features/chat/composer/ObsidianPrompts';
import { importOphelExport } from '@/features/chat/notes/importOphelExport';
import { saveChatNote } from '@/features/chat/notes/saveChatNote';
import { MarkdownContentRenderer } from '@/features/chat/rendering/markdown/MarkdownContentRenderer';
import type { WebChatBridge, WebCommand, WebMessage } from '@/features/chat/web-chat/WebChatBridge';
import { webMessageMarkdown } from '@/features/chat/web-chat/webMarkdown';
import { getWebProvider, parseChatThread, WEB_MODELS, WEB_PROVIDERS, type WebProvider } from '@/features/chat/web-chat/webProviders';

export const WEB_CHAT_VIEW = 'claudian-web-chat';

interface Turn {
  id: string;
  role: WebMessage['role'];
  text: string;
}

export class WebChatView {
  #renderer?: MarkdownContentRenderer;
  #root?: HTMLElement;
  #address?: HTMLInputElement;
  #restoredThread = '';
  #thread = '';
  #turns: Turn[] = [];
  #busy = false;
  #editId: string | null = null;
  #revision = 0;
  #refreshTimer?: number;
  #provider: WebProvider = WEB_PROVIDERS[0];
  #loadThread?: (url: string) => void;
  #providerChanged?: (provider: WebProvider) => void;

  constructor(
    private readonly app: App,
    private readonly component: Component,
    private readonly bridge: WebChatBridge,
    private readonly settings: () => void,
    private readonly chinese: boolean,
    private readonly returnToClaudian: () => void,
  ) {}

  get thread(): string {
    return this.#thread || this.#restoredThread;
  }

  get isVisible(): boolean {
    return !!this.#root && !this.#root.hidden;
  }

  restoreThread(state: unknown): void {
    if (this.#thread || !state || typeof state !== 'object' || !('thread' in state) || typeof state.thread !== 'string') return;
    this.#restoredThread = parseChatThread(state.thread) ?? '';
    if (this.#restoredThread) this.#provider = getWebProvider(new URL(this.#restoredThread).hostname) ?? this.#provider;
    if (this.#address) this.#address.value = this.#restoredThread;
  }

  selectProvider(provider: WebProvider): void {
    if (this.#provider === provider || this.#busy) return;
    this.#providerChanged?.(provider);
  }

  openThread(url: string): void {
    this.#loadThread?.(url);
  }

  private label(english: string, chinese: string): string {
    return this.chinese ? chinese : english;
  }

  async mount(root: HTMLElement): Promise<void> {
    this.#root = root;
    root.empty();
    root.addClass('claudian-web-chat');
    const header = root.createDiv({ cls: 'claudian-web-chat-header' });
    const threadRow = header.createDiv({ cls: 'claudian-web-chat-controls claudian-web-chat-actions' });
    const leftActions = threadRow.createDiv({ cls: 'claudian-web-chat-controls' });
    const connection = threadRow.createDiv({ cls: 'claudian-web-chat-connection', attr: { role: 'status' } });
    const rightActions = threadRow.createDiv({ cls: 'claudian-web-chat-controls' });
    const address = header.createEl('input', {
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
    const inputHeader = input.createDiv({ cls: 'claudian-web-chat-input-header' });
    inputHeader.createEl('strong', { text: 'Web chat' });
    const contextLabel = inputHeader.createSpan({ cls: 'claudian-web-chat-context' });
    contextLabel.hidden = true;
    let contextDraft = '';
    const composer = input.createEl('textarea', {
      attr: { 'aria-label': this.label('Message', '消息'), rows: '3', placeholder: this.label('Ask about your notes…', '就当前笔记或选段提问…') },
    });
    const toolbar = input.createDiv({ cls: 'claudian-web-chat-controls' });
    const status = footer.createDiv({ cls: 'claudian-web-chat-feedback', attr: { role: 'status', 'aria-live': 'polite' } });
    const button = (parent: HTMLElement, label: string, icon: string, action: () => unknown) => {
      const el = parent.createEl('button', { attr: { type: 'button', 'aria-label': label } });
      setIcon(el, icon);
      setTooltip(el, label);
      el.addEventListener('click', () => { void action(); });
      return el;
    };
    const openBrowser = (url: string) => window.open(url);
    const newChat = button(leftActions, this.label('New conversation', '新建对话'), 'plus', () => {
      if (this.#busy) return;
      if (this.#editId) {
        new Notice(this.label('Finish or cancel editing before starting a conversation.', '请先完成或取消编辑。'));
        return;
      }
      resetConversation();
      status.setText(this.label('New conversation', '新对话'));
      composer.focus();
    });
    button(leftActions, this.label('Choose an open conversation', '选择已打开的对话'), 'history', () => {
      const menu = new Menu();
      for (const { url, title } of this.bridge.conversations()) {
        const provider = getWebProvider(new URL(url).hostname);
        menu.addItem(item => item.setTitle(`${provider?.name ?? ''} · ${title || url.slice(-8)}`)
          .onClick(() => this.openThread(url)));
      }
      menu.addItem(item => item.setTitle(this.label('Enter conversation URL', '手动输入对话链接'))
        .onClick(() => { address.hidden = false; address.focus(); }));
      const rect = threadRow.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom });
    });
    button(rightActions, this.label('Open conversation in browser', '在浏览器打开'), 'external-link', () => {
      openBrowser(parseChatThread(address.value) ?? this.#provider.home);
    });
    button(rightActions, this.label('Web Chat provider settings', 'Web Chat 供应商设置'), 'sliders-horizontal', this.settings);
    for (const { label, prompt } of OBSIDIAN_PROMPTS) {
      const [zh, en] = label.split(' / ');
      const chip = quick.createEl('button', { text: this.label(en, zh), attr: { type: 'button' } });
      chip.addEventListener('click', () => {
        if (this.#busy) return;
        composer.value += `${composer.value.trim() ? '\n\n' : ''}${formatObsidianPrompt(prompt)}`;
        syncControls();
        composer.focus();
      });
    }
    const attach = button(toolbar, this.label('Insert note context', '插入笔记上下文'), 'paperclip', () => {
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
          contextDraft = context;
          contextLabel.setText(selection ? this.label('Selection', '笔记选段') : file.basename);
          syncControls();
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
    const send = button(toolbar, 'Send message', 'arrow-up', () => update(this.#editId ? 'edit' : 'send'));
    send.addClass('claudian-web-chat-send');
    const model = toolbar.createEl('button', {
      cls: 'claudian-web-chat-model claudian-model-btn',
      attr: { type: 'button', 'aria-haspopup': 'menu' },
    });
    const modelLabel = model.createSpan();
    setIcon(model.createSpan(), 'chevron-down');
    model.addEventListener('click', () => {
      const menu = new Menu();
      for (const [index, option] of WEB_MODELS.entries()) {
        const provider = WEB_PROVIDERS[index];
        menu.addItem(item => item.setIcon('globe').setTitle(option.label)
          .setChecked(this.#provider === provider).onClick(() => this.selectProvider(provider)));
      }
      menu.addSeparator();
      menu.addItem(item => item.setTitle(this.label('Return to Claudian models', '返回 Claudian 模型')).setIcon('bot')
        .onClick(this.returnToClaudian));
      const rect = model.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.top });
    });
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
      const paired = this.bridge.browserConnected();
      const ready = paired && (this.#thread ? explicit === this.#thread && threads.includes(this.#thread) : !address.value);
      const connected = threads.some(url => new URL(url).hostname === this.#provider.id);
      connection.toggleClass('is-connected', paired);
      const feedback = !paired ? this.label('Browser not connected', '浏览器未连接')
        : connected ? this.label('Conversation detected', '已连接 · 已检测到网页对话')
          : this.label('Connected · Ready for a new chat', '已连接 · 可开始新对话');
      if (connection.textContent !== 'Web chat') connection.setText('Web chat');
      connection.setAttribute('aria-label', feedback);
      const setupMessage = this.bridge.connectionError
        ? this.label('Local bridge unavailable', '本机中继不可用')
        : paired ? feedback : this.label('Waiting for Claudian Web Chat Bridge', '正在等待浏览器扩展连接');
      if (bridgeStatus.textContent !== setupMessage) bridgeStatus.setText(setupMessage);
      modelLabel.setText(`web/${this.#provider.id}`);
      model.setAttribute('aria-label', `Model: ${this.#provider.name}`);
      model.setAttribute('aria-description', feedback);
      attach.disabled = this.#busy;
      contextLabel.hidden = !contextDraft || !composer.value.includes(contextDraft);
      newChat.disabled = this.#busy;
      setupButton.hidden = paired;
      address.disabled = this.#busy;
      send.disabled = this.#busy || !ready || !composer.value.trim();
      composer.disabled = this.#busy;
      cancel.hidden = !this.#editId;
      send.setAttribute('aria-label', this.#editId ? 'Send edited question' : 'Send message');
    };
    address.addEventListener('input', syncControls);
    composer.addEventListener('input', syncControls);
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
        section.createEl('strong', { text: turn.role === 'user' ? 'You' : this.#provider.name });
        const actions = section.createDiv({ cls: 'claudian-web-chat-controls' });
        button(actions, 'Copy as Markdown', 'copy', async () => {
          try { await navigator.clipboard.writeText(turn.text); }
          catch { new Notice('Could not copy this message.'); }
        });
        if (turn === latest && this.#provider.id === 'chatgpt.com') {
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
        await saveChatNote(this.app, turns.map(turn => `## ${turn.role === 'user' ? 'You' : this.#provider.name}\n\n${turn.text}`).join('\n\n'), undefined, this.#thread);
      } catch (error) { new Notice(String(error)); }
    };
    toolbar.appendChild(send);
    const importFile = toolbar.createEl('input', { type: 'file', attr: { accept: '.md,.zip' } });
    importFile.hidden = true;
    importFile.addEventListener('change', () => {
      const file = importFile.files?.[0];
      importFile.value = '';
      if (!file || !/\.(?:md|zip)$/i.test(file.name)) return;
      void importOphelExport(this.app, file).catch((error: unknown) => new Notice(String(error)));
    });
    const exportButton = button(rightActions, this.label('Conversation actions', '导出与对话操作'), 'download', () => {
      const menu = new Menu();
      if (this.#thread) menu.addItem(item => item.setIcon('refresh-cw').setTitle(this.label('Refresh conversation', '刷新对话')).onClick(() => update('read')));
      if (this.#turns.length) menu.addItem(item => item.setIcon('download').setTitle(this.label('Export conversation', '导出整段对话')).onClick(() => exportChat()));
      menu.addItem(item => item.setIcon('file-up').setTitle(this.label('Import Ophel export', '导入 Ophel')).onClick(() => importFile.click()));
      for (const [index, turn] of this.#turns.entries()) {
        if (turn.role !== 'user') continue;
        const next = this.#turns[index + 1];
        menu.addItem(item => item.setIcon('file-plus').setTitle(`${this.label('Save turn', '保存此轮')} · ${turn.text.slice(0, 48)}`).onClick(() => {
          void exportChat(next?.role === 'assistant' ? [turn, next] : [turn]);
        }));
      }
      const rect = exportButton.getBoundingClientRect();
      menu.showAtPosition({ x: rect.left, y: rect.bottom });
    });

    const update = async (kind: WebCommand['kind']) => {
      const threads = providerThreads();
      const thread = parseChatThread(address.value) ?? (kind === 'read' && threads.length === 1 ? threads[0] : null);
      const fresh = kind === 'send' && !this.#thread && !address.value;
      if (!thread && !fresh) {
        status.setText(this.label('Select a conversation to load.', '请选择要载入的对话。'));
        return;
      }
      if (this.#busy || (!fresh && (!thread || (kind !== 'read' && thread !== this.#thread)))) return;
      if (kind === 'read' && thread !== this.#thread && (this.#editId || (this.#thread && composer.value.trim()))) {
        status.setText(this.label('Clear or send your draft before switching conversations.', '请先发送或清空草稿，再切换对话。'));
        address.value = this.#thread;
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
      status.setText(fresh ? this.label('Opening a new chat in Edge…', '正在 Edge 打开新对话…')
        : kind === 'read' ? this.label('Reading conversation…', '正在读取对话…')
          : this.label('Waiting for the browser…', '正在等待网页回复…'));
      try {
        const reply = fresh ? await this.bridge.startConversation(this.#provider, text)
          : { thread: thread!, messages: await this.bridge.request(thread!, command) };
        if (revision !== this.#revision) return;
        const { messages: result, thread: resolvedThread } = reply;
        this.#turns = result.map(turn => ({ id: turn.id, role: turn.role, text: webMessageMarkdown(root.ownerDocument, turn.html) }));
        if (command.kind !== 'read') {
          composer.value = '';
          this.#editId = null;
        }
        this.#thread = resolvedThread;
        this.#restoredThread = '';
        this.#provider = getWebProvider(new URL(resolvedThread).hostname) ?? this.#provider;
        address.value = resolvedThread;
        address.hidden = true;
        if (threadChanged) this.#editId = null;
        this.app.workspace.requestSaveLayout();
        await render();
        status.setText(this.label(`${result.length} messages loaded.`, `已载入 ${result.length} 条消息。`));
      } catch (error) {
        if (revision === this.#revision) status.setText(error instanceof Error ? error.message : String(error));
      } finally {
        if (revision === this.#revision) {
          this.#busy = false;
          syncControls();
        }
      }
    };
    const bridgeStatus = setup.createDiv({ cls: 'claudian-web-chat-setup-status', attr: { role: 'status' } });
    const setupButton = setup.createEl('button', { text: this.label('Connection settings', '连接设置'), attr: { type: 'button' } });
    setupButton.addEventListener('click', this.settings);
    address.addEventListener('keydown', event => {
      if (event.key === 'Enter') void update('read');
    });
    let autoLoaded = '';
    const providerThreads = () => this.bridge.availableThreads().filter(url => new URL(url).hostname === this.#provider.id);
    this.#loadThread = url => {
      if (this.#busy) return;
      address.value = url;
      void update('read');
    };
    const refreshConnection = () => {
      syncControls();
      const threads = providerThreads();
      const explicit = parseChatThread(address.value);
      const candidate = explicit && threads.includes(explicit) ? explicit : '';
      if (!root.hidden && !this.#busy && !this.#thread && candidate && candidate !== autoLoaded) {
        autoLoaded = candidate;
        void update('read');
      }
    };
    const resetConversation = () => {
      this.#thread = '';
      this.#restoredThread = '';
      this.#turns = [];
      this.#editId = null;
      address.value = '';
      autoLoaded = '';
      this.app.workspace.requestSaveLayout();
      void render();
      refreshConnection();
    };
    this.#providerChanged = provider => {
      if (composer.value.trim() && (this.#editId || this.#thread)) {
        new Notice(this.label('Clear or send the current draft first.', '请先发送或清空当前草稿。'));
        return;
      }
      this.#provider = provider;
      resetConversation();
      status.setText('');
    };
    this.#refreshTimer = window.setInterval(refreshConnection, 1000);
    syncControls();
    await render();
  }

  dispose(): void {
    if (this.#refreshTimer !== undefined) window.clearInterval(this.#refreshTimer);
    this.#refreshTimer = undefined;
    this.#loadThread = undefined;
    this.#root = undefined;
    this.#providerChanged = undefined;
    this.#revision++;
    this.#busy = false;
    this.#editId = null;
    this.#address = undefined;
    this.#renderer?.dispose();
    this.#renderer = undefined;
  }
}
