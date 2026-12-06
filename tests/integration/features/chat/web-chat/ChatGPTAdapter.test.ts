// @test-ci {"inputs":["edge-web-chat/chatgpt.js"]}
import { readFileSync } from 'node:fs';

import { JSDOM } from 'jsdom';

const script = readFileSync('edge-web-chat/chatgpt.js', 'utf8');
const initialPage = `
  <article data-testid="conversation-turn-1">
    <div data-message-author-role="user" data-message-id="u1"><span class="whitespace-pre-wrap">Old question</span></div>
    <button data-testid="edit-message-button">Edit</button>
  </article>
  <article data-testid="conversation-turn-2">
    <div data-message-author-role="assistant" data-message-id="a1"><p class="markdown">Old reply</p></div>
  </article>
  <form><div id="prompt-textarea"></div><button data-testid="send-button" type="button">Send</button></form>
`;

it.each([
  { tail: 'a1', expected: { messages: [{ id: 'u1', html: 'New question' }, { id: 'a2', html: 'New reply' }] }, submittedText: 'New question', editorMounted: true },
  { tail: 'stale', expected: { error: 'The webpage changed. Refresh the transcript and review your draft.' }, submittedText: '', editorMounted: false },
])('edits the original question only when the remote tail matches ($tail)', async ({ tail, expected, submittedText, editorMounted }) => {
  const dom = new JSDOM(initialPage, { url: 'https://chatgpt.com/c/thread', runScripts: 'outside-only' });
  const { window } = dom;
  const { document } = window;
  window.HTMLElement.prototype.getClientRects = () => [{ x: 0, y: 0 }] as unknown as DOMRectList;
  Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
    get(this: HTMLElement) { return this.textContent; },
  });
  const clickGlobalSend = vi.fn();
  document.querySelector('form button')?.addEventListener('click', clickGlobalSend);
  let submitted = '';
  const editor = document.createElement('textarea');
  const editSend = document.createElement('button');
  editSend.type = 'submit';
  document.querySelector('[data-testid="edit-message-button"]')?.addEventListener('click', () => {
    document.querySelector('article')?.append(editor, editSend);
  });
  editSend.addEventListener('click', () => {
    submitted = editor.value;
    const question = document.querySelector('[data-message-id="u1"] span');
    if (question) question.textContent = submitted;
    const reply = document.querySelector('[data-message-id="a1"]');
    reply?.setAttribute('data-message-id', 'a2');
    const answer = reply?.querySelector('p');
    if (answer) answer.textContent = 'New reply';
  });

  let finish!: (result: unknown) => void;
  const result = new Promise(resolve => { finish = resolve; });
  Object.defineProperty(window, 'chrome', {
    value: { runtime: {
      sendMessage: (message: { route: string }) => {
        if (message.route === 'claim') {
          return Promise.resolve({ id: 'job', command: { kind: 'edit', text: 'New question', target: 'u1', tail } });
        }
        finish(message);
        return Promise.resolve(null);
      },
    } },
  });
  const originalTimeout = window.setTimeout.bind(window);
  window.setTimeout = (handler, timeout) => originalTimeout(handler, timeout === 850 ? timeout : 0);
  try {
    window.eval(script);
    await expect(result).resolves.toMatchObject(expected);
    expect(submitted).toBe(submittedText);
    expect(editor.isConnected).toBe(editorMounted);
    expect(clickGlobalSend).not.toHaveBeenCalled();
  } finally {
    window.close();
  }
});
