const claudianJobs = new Map();
const launchTabs = new Map();
const homes = new Set(['https://chatgpt.com/', 'https://chat.deepseek.com/', 'https://gemini.google.com/app']);
const isThread = url => /^https:\/\/(?:chatgpt\.com\/c|chat\.deepseek\.com\/a\/chat\/s|gemini\.google\.com\/app)\/[\w-]+$/.test(url);
function canonicalPage(value) {
  if (!value) return null;
  const url = new URL(value);
  const path = url.pathname === '/' ? '/' : url.pathname.replace(/\/$/, '');
  return `${url.origin}${path}`;
}
let claudianClaiming = false;
let timer;
let bridge;
const relayBase = 'http://127.0.0.1:43187';

async function relay(route, body = {}, worker = false) {
  return fetch(`${relayBase}/${route}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(bridge ? { Authorization: `Bearer ${bridge}` } : {}),
      ...(worker ? { 'X-Claudian-Worker': '1' } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(4000),
  });
}

async function connect() {
  if (!bridge) {
    const discovery = await relay('discover', {}, true);
    if (!discovery.ok) return null;
    const { protocol, token } = await discovery.json();
    if (protocol !== 1 || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
    bridge = token;
  }
  const response = await relay('heartbeat', {}, true);
  if (!response.ok) bridge = undefined;
  return response.ok ? response : null;
}

async function heartbeat() {
  clearTimeout(timer);
  let connected = false;
  try {
    const response = await connect();
    connected = !!response;
    if (response?.status === 200) {
      const { open } = await response.json();
      if (open && homes.has(open.url)) {
        try {
          const tab = await chrome.tabs.create({ url: open.url, active: false });
          launchTabs.set(tab.id, open.id);
        } catch {
          await relay('result', { id: open.id, thread: open.url, error: 'Edge could not open the chat website.' });
        }
      }
    }
  } catch {
    bridge = undefined;
  }
  clearTimeout(timer);
  timer = setTimeout(heartbeat, 1500);
  return connected;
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
  if (message?.route === 'status' && sender.id === chrome.runtime.id && sender.url === chrome.runtime.getURL('pair.html')) {
    void heartbeat().then(respond);
    return true;
  }
  if (!message || !['claim', 'result', 'keepalive'].includes(message.route)) return false;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab || !sender.url) return false;
  const url = new URL(sender.url);
  const page = canonicalPage(sender.url);
  const job = claudianJobs.get(sender.tab.id);
  const freshResult = message.route !== 'claim' && job?.fresh && job.thread === message.thread
    && (page === job.thread || (isThread(page) && url.origin === new URL(job.thread).origin));
  if (!isThread(page) && !homes.has(page)) return false;
  if (!freshResult && page !== message.thread
    && (!isThread(message.thread) || new URL(message.thread).origin !== url.origin)) return false;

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
      if (!bridge) return null;
      if (page !== message.thread && !freshResult
        && canonicalPage((await chrome.tabs.get(tab)).url) !== message.thread) return null;
      const current = freshResult && message.route === 'result' && message.messages
        ? canonicalPage((await chrome.tabs.get(tab)).url) : undefined;
      const response = await relay(message.route, {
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
