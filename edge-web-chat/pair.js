const form = document.querySelector('form');
const output = document.querySelector('output');
const code = document.querySelector('#code');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const match = /^([1-9]\d{0,4}):([a-f0-9]{64})$/.exec(code.value.trim());
  if (!match || Number(match[1]) > 65535) {
    output.value = 'Invalid pairing code.';
    return;
  }
  await chrome.storage.session.set({ bridge: { port: Number(match[1]), token: match[2] } });
  code.value = '';
  output.value = 'Saved. Open a ChatGPT, DeepSeek, or Gemini conversation, then check the connection in Claudian.';
});

document.querySelector('#disconnect').addEventListener('click', async () => {
  await chrome.storage.session.remove('bridge');
  output.value = 'Disconnected.';
});
