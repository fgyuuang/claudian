const MESSAGE_SELECTOR = '[data-message-author-role][data-message-id]';
const STOP_SELECTOR = 'button[data-testid="stop-button"]';
const SEND_SELECTOR = 'button[data-testid="send-button"]';
const EDIT_SELECTOR = 'button[data-testid="edit-message-button"], button[data-testid="edit-button"], button[aria-label="Edit message"], button[aria-label="编辑消息"]';
const wait = (milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds));

function currentThread() {
  return /^\/c\/[a-z0-9-]+\/?$/i.test(location.pathname)
    ? `${location.origin}${location.pathname.replace(/\/$/, '')}` : null;
}

function getMessages() {
  return [...document.querySelectorAll(MESSAGE_SELECTOR)]
    .filter(node => ['user', 'assistant'].includes(node.dataset.messageAuthorRole) && node.getClientRects().length);
}

function messageContent(node) {
  const content = node.querySelector('.markdown, .whitespace-pre-wrap') ?? node;
  const clone = content.cloneNode(true);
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

function snapshot() {
  return getMessages().map(node => ({
    id: node.dataset.messageId,
    role: node.dataset.messageAuthorRole,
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
  return text.replace(/\s+/g, ' ').trim();
}

function readyButton(button) {
  return button && !button.disabled && button.getAttribute('aria-disabled') !== 'true';
}

async function run(thread, command) {
  const verifyThread = () => {
    if (currentThread() !== thread) throw new Error('The ChatGPT tab navigated to a different thread.');
  };
  verifyThread();
  const before = getMessages();
  if (!before.length && !document.querySelector('#prompt-textarea')) {
    throw new Error('ChatGPT is still loading or requires login.');
  }
  if (command.kind === 'read') return snapshot();
  if (document.querySelector(STOP_SELECTOR)) throw new Error('ChatGPT is still generating a reply.');
  const last = before[before.length - 1];
  if ((last?.dataset.messageId ?? '') !== command.tail) {
    throw new Error('The webpage changed. Refresh the transcript and review your draft.');
  }
  const oldIds = new Set(before.map(node => node.dataset.messageId));
  let submit;
  if (command.kind === 'edit') {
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
    const editor = document.querySelector('#prompt-textarea');
    if (!editor || normalized(editor.innerText)) throw new Error('Clear the current draft in Edge before sending from Claudian.');
    const form = editor.closest('form');
    if (form?.querySelector('button[aria-label*="Remove file" i], button[aria-label*="移除文件"], [data-testid*="attachment" i]')) {
      throw new Error('Remove the pending attachment in Edge before sending a text-only message from Claudian.');
    }
    if (!replaceText(editor, command.text)) throw new Error('ChatGPT did not accept the draft text.');
    await wait(100);
    submit = document.querySelector(SEND_SELECTOR);
  }
  verifyThread();
  if (!readyButton(submit)) throw new Error('ChatGPT did not enable Send. Check the draft in Edge.');
  submit.click();

  let previous = '';
  let stableReads = 0;
  for (let i = 0; i < 170; i++) {
    await wait(1_000);
    verifyThread();
    const messages = getMessages();
    const assistant = messages[messages.length - 1];
    const user = [...messages].reverse().find(node => node.dataset.messageAuthorRole === 'user');
    const prompt = user?.querySelector('.whitespace-pre-wrap') ?? user;
    const submitted = prompt && normalized(prompt.innerText) === normalized(command.text);
    const answer = assistant?.dataset.messageAuthorRole === 'assistant'
      && !oldIds.has(assistant.dataset.messageId) && messageContent(assistant);
    if (!submitted || !answer || document.querySelector(STOP_SELECTOR)) {
      stableReads = 0;
      continue;
    }
    stableReads = previous === answer ? stableReads + 1 : 0;
    previous = answer;
    if (stableReads >= 2) return snapshot();
  }
  throw new Error('ChatGPT did not confirm the new reply. Check the thread in Edge before retrying.');
}

async function poll() {
  const thread = currentThread();
  try {
    if (!thread) return;
    const job = await chrome.runtime.sendMessage({ route: 'claim', thread });
    if (!job) return;
    const keepalive = setInterval(() => {
      chrome.runtime.sendMessage({ route: 'keepalive', thread }).catch(() => {});
    }, 10000);
    let result;
    try {
      result = { messages: await run(thread, job.command) };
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
