const output = document.querySelector('output');
const refresh = document.querySelector('#refresh');
const chinese = navigator.language.startsWith('zh');
const label = (en, zh) => chinese ? zh : en;
document.documentElement.lang = chinese ? 'zh-CN' : 'en';
refresh.textContent = label('Check connection', '检查连接');

async function check() {
  refresh.disabled = true;
  output.value = label('Looking for Claudian…', '正在查找 Claudian…');
  let connected = false;
  try {
    connected = await chrome.runtime.sendMessage({ route: 'status' }) === true;
  } catch {
    // The extension may be reloading.
  }
  output.dataset.state = connected ? 'connected' : 'error';
  output.value = connected
    ? label('Connected to Claudian', '已连接 Claudian')
    : label('Claudian not detected. Open Obsidian and enable Claudian.', '未检测到 Claudian，请打开 Obsidian 并启用 Claudian。');
  refresh.disabled = false;
}

refresh.addEventListener('click', check);
void check();
