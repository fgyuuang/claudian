const claudianJobs = new Map();
let claudianClaiming = false;

function claudianOwnsBrowser() {
  const now = Date.now();
  for (const [tab, job] of claudianJobs) {
    if (job.expires < now) claudianJobs.delete(tab);
  }
  return claudianClaiming || claudianJobs.size > 0;
}

// The combined build assigns this to the Zotero worker's admission state.
let zoteroOwnsBrowser = () => false;

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (!message || !['claim', 'result', 'keepalive'].includes(message.route)) return false;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab
    || !/^https:\/\/(?:chatgpt\.com\/c|chat\.deepseek\.com\/a\/chat\/s|gemini\.google\.com\/app)\/[\w-]+$/.test(message.thread ?? '')
    || sender.url?.split(/[?#]/, 1)[0].replace(/\/$/, '') !== message.thread) return false;

  (async () => {
    const tab = sender.tab.id;
    if (message.route === 'keepalive') return null;
    if (message.route === 'claim') {
      if (claudianOwnsBrowser() || zoteroOwnsBrowser()) return null;
      claudianClaiming = true;
    } else if (claudianJobs.get(tab)?.id !== message.id) {
      return null;
    }
    try {
      const { bridge } = await chrome.storage.session.get('bridge');
      if (!bridge) return null;
      const response = await fetch(`http://127.0.0.1:${bridge.port}/${message.route}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          thread: message.thread, title: message.title, id: message.id, messages: message.messages, error: message.error,
        }),
      });
      if (response.status !== 200) return null;
      const job = await response.json();
      if (message.route === 'claim') claudianJobs.set(tab, { id: job.id, expires: Date.now() + 185_000 });
      return job;
    } finally {
      if (message.route === 'claim') claudianClaiming = false;
      else claudianJobs.delete(tab);
    }
  })().then(respond, () => respond(null));
  return true;
});
