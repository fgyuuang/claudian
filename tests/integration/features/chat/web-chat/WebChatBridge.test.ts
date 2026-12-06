import { WebChatBridge } from '@/features/chat/web-chat/WebChatBridge';

const thread = 'https://chatgpt.com/c/test-thread';

it('restricts claims to the paired browser and the bound thread, then delivers one edit result', async () => {
  const bridge = new WebChatBridge(0);
  try {
    const port = await bridge.start();
    const extensionOrigin = 'chrome-extension://jhlaalealblicpchjfjbdpchjkaonflk';
    const discovery = (origin: string) => fetch(`http://127.0.0.1:${port}/discover`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, 'x-claudian-worker': '1' },
      body: '{}',
    });
    expect((await discovery('https://chatgpt.com')).status).toBe(403);
    expect((await discovery('chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).status).toBe(403);
    const reply = await discovery(extensionOrigin);
    expect(reply.status).toBe(200);
    const { token } = await reply.json() as { token: string };
    const post = (route: string, payload: object, auth = token, origin = extensionOrigin) =>
      fetch(`http://127.0.0.1:${port}/${route}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${auth}`,
          'content-type': 'application/json',
          origin,
        },
        body: JSON.stringify(payload),
      });
    expect(bridge.browserConnected()).toBe(false);
    expect((await post('heartbeat', {}, 'wrong')).status).toBe(403);
    expect(bridge.browserConnected()).toBe(false);
    expect((await post('heartbeat', {})).status).toBe(204);
    expect(bridge.browserConnected()).toBe(true);
    expect(bridge.availableThreads()).toEqual([]);
    const command = { kind: 'edit', text: 'Revised', target: 'question-id', tail: 'old-answer' } as const;
    const result = bridge.request(thread, command);
    expect((await post('claim', { thread }, 'wrong')).status).toBe(403);
    expect((await post('claim', { thread }, token, 'https://chatgpt.com')).status).toBe(403);
    expect((await post('claim', { thread: 'https://chatgpt.com/c/other-thread' })).status).toBe(204);
    const claim = await post('claim', { thread });
    expect(claim.status).toBe(200);
    const lease = await claim.json() as { id: string; command: unknown };
    expect(lease.command).toEqual(command);
    expect((await post('claim', { thread })).status).toBe(204);
    await post('result', { thread, id: 'wrong', error: 'Unexpected result' });
    const messages = [{ id: 'answer-id', role: 'assistant', html: '<p>Answer</p>' }];
    expect((await post('result', { thread, id: lease.id, messages })).status).toBe(204);
    await expect(result).resolves.toEqual(messages);
    expect((await post('disconnect', {})).status).toBe(204);
    expect(bridge.browserConnected()).toBe(false);
    expect(bridge.availableThreads()).toEqual([]);
  } finally {
    bridge.close();
  }
});
