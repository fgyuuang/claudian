const claudianJobs = new Map();
const launchTabs = new Map();
const homes = new Set(['https://chatgpt.com/', 'https://chat.deepseek.com/', 'https://gemini.google.com/app']);
const isThread = url => /^https:\/\/(?:chatgpt\.com\/c|chat\.deepseek\.com\/a\/chat\/s|gemini\.google\.com\/app)\/[\w-]+$/.test(url);
let claudianClaiming = false;
let timer;

async function relay(bridge, route, body = {}, worker = false) {
  return fetch(`http://127.0.0.1:${bridge.port}/${route}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json',
      ...(worker ? { 'X-Claudian-Worker': '1' } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
}

async function heartbeat() {
  clearTimeout(timer);
  try {
    const { bridge } = await chrome.storage.session.get('bridge');
    if (!bridge) return;
    const response = await relay(bridge, 'heartbeat', {}, true);
    if (response.status === 200) {
      const { open } = await response.json();
      if (open && homes.has(open.url)) {
        try {
          const tab = await chrome.tabs.create({ url: open.url, active: false });
          launchTabs.set(tab.id, open.id);
        } catch {
          await relay(bridge, 'result', { id: open.id, thread: open.url, error: 'Edge could not open the chat website.' });
        }
      }
    }
  } catch {
    // Obsidian can be closed while Edge remains open.
  }
  timer = setTimeout(heartbeat, 1500);
}

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm.name === 'claudian-heartbeat') void heartbeat();
});
void chrome.alarms.create('claudian-heartbeat', { periodInMinutes: 0.5 });
void heartbeat();
chrome.tabs.onRemoved.addListener(tab => {
  launchTabs.delete(tab);
  claudianJobs.delete(tab);
});

function claudianOwnsBrowser() {
  const now = Date.now();
  for (const [tab, job] of claudianJobs) {
    if (job.expires < now) claudianJobs.delete(tab);
  }
  return claudianClaiming || claudianJobs.size > 0;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.route === 'paired' && sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('pair.html')) {
    void heartbeat();
    return false;
  }
  if (!message || !['claim', 'result', 'keepalive'].includes(message.route)) return false;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab || !sender.url) return false;
  const url = new URL(sender.url);
  const page = `${url.origin}${url.pathname === '/' ? '/' : url.pathname.replace(/\/$/, '')}`;
  const job = claudianJobs.get(sender.tab.id);
  const freshResult = message.route !== 'claim' && job?.fresh && job.thread === message.thread
    && (page === job.thread || (isThread(page) && url.origin === new URL(job.thread).origin));
  if ((!isThread(page) && !homes.has(page)) || (!freshResult && page !== message.thread)) return false;

  (async () => {
    const tab = sender.tab.id;
    if (message.route === 'keepalive') return null;
    if (message.route === 'claim') {
      if (claudianOwnsBrowser()) return null;
      claudianClaiming = true;
    } else if (claudianJobs.get(tab)?.id !== message.id) {
      return null;
    }
    try {
      const { bridge } = await chrome.storage.session.get('bridge');
      if (!bridge) return null;
      const current = freshResult && message.route === 'result' && message.messages
        ? (await chrome.tabs.get(tab)).url?.split(/[?#]/, 1)[0].replace(/\/$/, '') : undefined;
      const response = await relay(bridge, message.route, {
        thread: message.thread, title: message.title, id: message.id, messages: message.messages, error: message.error,
        ready: message.ready === true, launch: launchTabs.get(tab),
        conversation: current === message.conversation && isThread(current) ? current : undefined,
      });
      if (response.status !== 200) return null;
      const job = await response.json();
      if (message.route === 'claim') {
        claudianJobs.set(tab, { id: job.id, thread: message.thread, fresh: job.fresh, expires: Date.now() + 185_000 });
        if (job.fresh) launchTabs.delete(tab);
      }
      return job;
    } finally {
      if (message.route === 'claim') claudianClaiming = false;
      else claudianJobs.delete(tab);
    }
  })().then(respond, () => respond(null));
  return true;
});
