chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab
    || !/^https:\/\/chatgpt\.com\/c\/[a-z0-9-]+$/i.test(message?.thread ?? '')
    || !sender.url?.startsWith('https://chatgpt.com/')
    || !['claim', 'result'].includes(message?.route)) return false;

  (async () => {
    const { bridge } = await chrome.storage.session.get('bridge');
    if (!bridge) return null;
    const response = await fetch(`http://127.0.0.1:${bridge.port}/${message.route}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        thread: message.thread, id: message.id, messages: message.messages, error: message.error,
      }),
    });
    return response.status === 200 ? response.json() : null;
  })().then(respond, () => respond(null));
  return true;
});
