const webAdapters = {
  'chatgpt.com': {
    home: '/',
    thread: /^\/c\/[\w-]+\/?$/,
    message: '[data-message-author-role][data-message-id]',
    role: node => node.dataset.messageAuthorRole,
    id: node => node.dataset.messageId,
    content: '.markdown, .whitespace-pre-wrap',
    composer: '#prompt-textarea',
    send: () => document.querySelector('button[data-testid="send-button"]'),
    stop: () => document.querySelector('button[data-testid="stop-button"]'),
  },
  'chat.deepseek.com': {
    home: '/',
    thread: /^\/a\/chat\/s\/[\w-]+\/?$/,
    message: 'div.ds-message',
    role: node => node.querySelector('.ds-markdown') ? 'assistant' : 'user',
    id: node => node.id,
    content: '.ds-markdown',
    composer: 'textarea#chat-input, textarea[placeholder="Message DeepSeek"], textarea',
    send: editor => {
      for (let root = editor.parentElement, level = 0; root && level < 7; root = root.parentElement, level++) {
        const button = root.querySelector('[aria-label="Send" i], [aria-label="发送"], [data-testid="send-button"]');
        if (button) return button;
        const controls = [...root.querySelectorAll('.ds-icon-button[role="button"][aria-disabled][class*="primary"]')]
          .filter(control => control.getClientRects().length);
        if (controls.length === 1) return controls[0];
      }
      return null;
    },
    stop: () => document.querySelector('textarea#chat-input:disabled, textarea[placeholder="Message DeepSeek"]:disabled, [aria-label="Stop generating" i], [aria-label="停止生成"], .ds-markdown--streaming'),
  },
  'gemini.google.com': {
    home: '/app',
    thread: /^\/app\/[\w-]+\/?$/,
    message: '.conversation-container user-query, .conversation-container model-response',
    role: node => node.matches('user-query') ? 'user' : 'assistant',
    id: node => node.id || node.closest('.conversation-container')?.id,
    content: 'message-content .markdown, .query-text, .query-text-line',
    composer: '.ql-editor[role="textbox"][contenteditable="true"]',
    send: editor => editor.closest('input-container')?.querySelector('button:has(mat-icon[fonticon="arrow_upward"]), button.send-button:not(.stop-button)'),
    stop: () => document.querySelector('input-container button:has(mat-icon[fonticon="stop"]), input-container button.stop-button'),
  },
};
const adapter = webAdapters[location.hostname];
const EDIT_SELECTOR = 'button[data-testid="edit-message-button"], button[data-testid="edit-button"], button[aria-label="Edit message"], button[aria-label="编辑消息"]';
const wait = (milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds));

function currentThread() {
  return adapter?.thread.test(location.pathname)
    ? `${location.origin}${location.pathname.replace(/\/$/, '')}` : null;
}

function currentPage() {
  const path = location.pathname === '/' ? '/' : location.pathname.replace(/\/$/, '');
  return currentThread() ?? (adapter?.home === path ? `${location.origin}${path}` : null);
}

function getMessages() {
  return [...document.querySelectorAll(adapter.message)]
    .filter(node => ['user', 'assistant'].includes(adapter.role(node)) && node.getClientRects().length);
}

function messageContent(node) {
  const content = location.hostname === 'chat.deepseek.com' && adapter.role(node) === 'assistant'
    ? [...node.querySelectorAll(adapter.content)].find(candidate => !candidate.closest('.ds-think-content'))
    : node.querySelector(adapter.content);
  const clone = (content ?? node).cloneNode(true);
  clone.querySelectorAll('button, script, style, iframe, canvas, form, input, textarea').forEach(child => {
    if (child.matches('iframe, canvas')) {
      const fallback = document.createElement('p');
      fallback.textContent = '[Interactive content: open the original conversation.]';
      child.replaceWith(fallback);
    } else {
      child.remove();
    }
  });
  return clone.innerHTML;
}

function snapshot(nodes = getMessages()) {
  return nodes.map((node, index) => ({
    id: location.hostname === 'chatgpt.com' ? adapter.id(node)
      : `${adapter.id(node) || index}:${adapter.role(node)}`,
    role: adapter.role(node),
    html: messageContent(node),
  }));
}

function replaceText(editor, text) {
  editor.focus();
  if (editor instanceof HTMLTextAreaElement) {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(editor, text);
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    return editor.value === text;
  }
  const range = document.createRange();
  range.selectNodeContents(editor);
  const selection = getSelection();
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand('insertText', false, text);
  return normalized(editor.innerText) === normalized(text);
}

function normalized(text) {
  return (text || '').replace(/\s+/g, ' ').trim();
}

function readyButton(button) {
  return button && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
}

async function run(thread, command, fresh) {
  let submittedToWebsite = false;
  let boundThread = fresh ? null : thread;
  const verifyThread = () => {
    if (fresh && submittedToWebsite) boundThread ??= currentThread();
    if (currentPage() !== (boundThread ?? thread)) throw new Error('The browser tab navigated to a different thread.');
  };
  verifyThread();
  const before = getMessages();
  if (!before.length && !document.querySelector(adapter.composer)) {
    throw new Error('The webpage is still loading or requires login.');
  }
  const original = snapshot(before);
  if (fresh && original.length) throw new Error('The new page already has messages. Open a fresh chat.');
  if (command.kind === 'read') return original;
  if (adapter.stop()) throw new Error('The webpage is still generating a reply.');
  if ((original.at(-1)?.id ?? '') !== command.tail) {
    throw new Error('The webpage changed. Refresh the transcript and review your draft.');
  }
  const oldIds = new Set(original.map(message => message.id));
  let submit;
  if (command.kind === 'edit') {
    if (location.hostname !== 'chatgpt.com') throw new Error('Edit this message in the browser.');
    const user = [...before].reverse().find(node => node.dataset.messageAuthorRole === 'user');
    if (user?.dataset.messageId !== command.target) throw new Error('The latest question changed. Refresh the transcript.');
    const turn = user.closest('[data-testid^="conversation-turn-"], article');
    const edit = turn?.querySelector(EDIT_SELECTOR);
    if (!edit) throw new Error('The ChatGPT edit button is unavailable. Edit the message in Edge.');
    edit.click();
    await wait(150);
    verifyThread();
    const editor = turn.querySelector('textarea, [contenteditable="true"]');
    if (!editor || !replaceText(editor, command.text)) throw new Error('ChatGPT did not accept the edited text.');
    await wait(100);
    submit = turn.querySelector('button[data-testid="send-button"], button[type="submit"]')
      ?? [...turn.querySelectorAll('button')].find(button => /^(send|发送)$/i.test(button.textContent.trim()));
  } else {
    const editor = [...document.querySelectorAll(adapter.composer)].find(node => node.getClientRects().length);
    if (!editor || normalized(editor.value ?? editor.innerText)) throw new Error('Clear the current draft in Edge before sending from Claudian.');
    const form = editor.closest('form, input-container') ?? editor.parentElement?.parentElement;
    if (form?.querySelector('button[aria-label*="Remove file" i], button[aria-label*="移除文件"], [data-testid*="attachment" i]')) {
      throw new Error('Remove the pending attachment in Edge before sending a text-only message from Claudian.');
    }
    if (!replaceText(editor, command.text)) throw new Error('The webpage did not accept the draft text.');
    for (let i = 0; i < 20; i++) {
      verifyThread();
      submit = adapter.send(editor);
      if (readyButton(submit)) break;
      await wait(100);
    }
  }
  verifyThread();
  if (!readyButton(submit)) throw new Error('The webpage did not enable Send. Check the draft in Edge.');
  submittedToWebsite = true;
  submit.click();

  let previous = '';
  let stableReads = 0;
  for (let i = 0; i < 170; i++) {
    await wait(1_000);
    verifyThread();
    const messages = getMessages();
    const user = [...messages].reverse().find(node => adapter.role(node) === 'user');
    const prompt = user?.querySelector('.whitespace-pre-wrap, .query-text, .query-text-line') ?? user;
    const submitted = prompt && normalized(prompt.innerText) === normalized(command.text);
    const last = snapshot(messages).at(-1);
    const answer = last?.role === 'assistant' && !oldIds.has(last.id) && last.html;
    if (!submitted || !answer || adapter.stop()) {
      stableReads = 0;
      continue;
    }
    stableReads = previous === answer ? stableReads + 1 : 0;
    previous = answer;
    if (boundThread && stableReads >= (location.hostname === 'chat.deepseek.com' ? 4 : 2)) return snapshot(messages);
  }
  throw new Error('The webpage did not confirm the new reply. Check the thread in Edge before retrying.');
}

async function poll() {
  const thread = currentPage();
  try {
    if (!thread) return;
    const ready = [...document.querySelectorAll(adapter.composer)].some(node => node.getClientRects().length);
    const job = await chrome.runtime.sendMessage({ route: 'claim', thread, title: document.title, ready });
    if (!job) return;
    const keepalive = setInterval(() => {
      chrome.runtime.sendMessage({ route: 'keepalive', thread }).catch(() => {});
    }, 10000);
    let result;
    try {
      const messages = await run(thread, job.command, job.fresh);
      result = { messages, conversation: job.fresh ? currentThread() : undefined };
    } catch (error) {
      result = { error: error.message };
    } finally {
      clearInterval(keepalive);
    }
    await chrome.runtime.sendMessage({ route: 'result', thread, id: job.id, ...result });
  } catch {
    // A pending request expires on the host if the extension or tab disconnects.
  } finally {
    setTimeout(poll, 850);
  }
}

void poll();
