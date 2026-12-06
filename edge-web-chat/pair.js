const form = document.querySelector('form');
const output = document.querySelector('output');
const code = document.querySelector('#code');
const pair = form.querySelector('[type="submit"]');
const disconnect = document.querySelector('#disconnect');
const chinese = navigator.language.startsWith('zh');
const label = (en, zh) => chinese ? zh : en;
document.documentElement.lang = chinese ? 'zh-CN' : 'en';
form.querySelector('label').textContent = label('Pairing code', '配对码');
pair.textContent = label('Pair', '配对');
disconnect.textContent = label('Disconnect', '断开');

function show(state, text) {
  output.dataset.state = state;
  output.value = text;
}

async function probe(bridge, route = 'heartbeat') {
  const response = await fetch(`http://127.0.0.1:${bridge.port}/${route}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${bridge.token}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(3500),
  });
  return response.status === 204;
}

async function check() {
  const { bridge } = await chrome.storage.session.get('bridge');
  disconnect.disabled = !bridge;
  if (!bridge) {
    show('idle', label('Not paired', '尚未配对'));
    return;
  }
  try {
    if (await probe(bridge)) {
      show('connected', label('Connected to Claudian', '已连接 Claudian'));
      return;
    }
  } catch {
    // A stale pairing code can point to a closed Obsidian process.
  }
  show('error', label('Connection expired. Copy a new code from Claudian.', '连接已失效，请从 Claudian 复制新配对码。'));
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const match = /^([1-9]\d{0,4}):([a-f0-9]{64})$/.exec(code.value.trim());
  if (!match || Number(match[1]) > 65535) {
    show('error', label('Invalid pairing code', '配对码格式不正确'));
    return;
  }
  const bridge = { port: Number(match[1]), token: match[2] };
  pair.disabled = true;
  disconnect.disabled = true;
  show('idle', label('Verifying with Claudian…', '正在验证与 Claudian 的连接…'));
  try {
    if (!await probe(bridge)) throw new Error('Pairing rejected');
    await chrome.storage.session.set({ bridge });
    void chrome.runtime.sendMessage({ route: 'paired' }).catch(() => {});
    code.value = '';
    disconnect.disabled = false;
    show('connected', label('Connected to Claudian', '已连接 Claudian'));
  } catch {
    disconnect.disabled = !(await chrome.storage.session.get('bridge')).bridge;
    show('error', label('Pairing failed. Keep Obsidian open and copy a new code.', '配对失败。请保持 Obsidian 打开并复制新配对码。'));
  } finally {
    pair.disabled = false;
  }
});

disconnect.addEventListener('click', async () => {
  const { bridge } = await chrome.storage.session.get('bridge');
  await chrome.storage.session.remove('bridge');
  if (bridge) await probe(bridge, 'disconnect').catch(() => {});
  disconnect.disabled = true;
  show('idle', label('Disconnected', '已断开'));
});

void check();
