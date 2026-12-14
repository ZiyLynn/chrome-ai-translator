const $ = id => document.getElementById(id);

const ENGINE_LABELS = {
  deepseek: 'DeepSeek API Key',
  openai: 'OpenAI 兼容接口配置',
  kimi: 'Kimi / Moonshot API Key',
  google: '谷歌翻译（免费接口）'
};

function send(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, response => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve(response);
    });
  });
}

function pingContent(tabId) {
  return new Promise(resolve => {
    chrome.tabs.sendMessage(tabId, { type: 'PING' }, response => {
      resolve(!chrome.runtime.lastError && !!response && response.ok === true);
    });
  });
}

function injectContent(tabId) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }, () => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve();
    });
  });
}

async function ensureContent(tab) {
  if (typeof tab.url === 'string' && /^(chrome|edge|about|view-source|chrome-extension):/i.test(tab.url)) {
    throw new Error('浏览器内置页面和扩展商店不支持翻译，请在普通网页上使用');
  }
  if (await pingContent(tab.id)) return;
  await injectContent(tab.id);
  if (!(await pingContent(tab.id))) throw new Error('内容脚本注入失败，请刷新页面后重试');
}

async function tabSend(message) {
  const tabs = await new Promise((resolve, reject) => {
    chrome.tabs.query({ active: true, currentWindow: true }, result => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve(result);
    });
  });
  const tab = tabs[0];
  if (!tab || !tab.id) throw new Error('没有找到当前标签页');
  await ensureContent(tab);
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tab.id, message, response => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      resolve(response);
    });
  });
}

function setResult(text, isError = false) {
  const el = $('result');
  el.textContent = text || '';
  el.classList.toggle('error', isError);
}

function applyTranslationState(state) {
  const s = state || { status: 'idle' };
  $('translate').disabled = s.status === 'translating';
  if (s.status === 'translating') {
    setResult(s.message || `正在翻译 ${s.done || 0}/${s.total || 0}…`);
  } else if (s.status === 'done') {
    setResult(s.message || '翻译完成。');
  } else if (s.status === 'error') {
    setResult(s.message || '翻译失败。', true);
  } else {
    setResult('');
  }
}

async function loadTranslationState() {
  const res = await send({ type: 'GET_TRANSLATION_STATE' });
  if (res && res.ok) applyTranslationState(res.state);
}

chrome.storage.session.onChanged.addListener(changes => {
  if (changes.translationState) applyTranslationState(changes.translationState.newValue);
});

function renderEngine(engine, settings) {
  const cfg = settings.engines[engine] || {};
  $('configTitle').textContent = ENGINE_LABELS[engine] || engine;
  $('apiKey').value = cfg.apiKey || '';
  $('apiKey').placeholder = cfg.apiKey ? 'API Key 已保存' : '请输入 API Key';
  $('baseUrl').value = cfg.baseUrl || '';
  $('model').value = cfg.model || '';
  const isGoogle = engine === 'google';
  $('endpointFields').style.display = isGoogle ? 'none' : 'block';
  $('apiKey').disabled = isGoogle;
  $('saveKey').disabled = isGoogle;
  $('clearKey').disabled = isGoogle;
  const scope = settings.keyScope === 'local' ? 'local' : 'session';
  document.querySelector(`input[name="keyScope"][value="${scope}"]`).checked = true;
  $('keyStatus').textContent = isGoogle
    ? '谷歌翻译免费接口无需 API Key 或 URL 配置。'
    : (scope === 'session' ? 'Key 将仅保存到本次浏览器会话。' : 'Key 将持久保存在本机。');
}

async function fetchSettings() {
  const res = await send({ type: 'GET_SETTINGS' });
  if (!res || !res.ok) throw new Error((res && res.error) || '读取配置失败');
  return res.settings;
}

async function loadSettings() {
  const settings = await fetchSettings();
  $('engine').value = settings.engine;
  $('showUnder').checked = settings.showUnderTranslation !== false;
  renderEngine(settings.engine, settings);
  return settings;
}

function collectSettings(base) {
  const s = JSON.parse(JSON.stringify(base));
  const engine = $('engine').value;
  s.engine = engine;
  s.showUnderTranslation = $('showUnder').checked;
  s.keyScope = document.querySelector('input[name="keyScope"]:checked').value;
  s.engines[engine].apiKey = $('apiKey').value.trim();
  if (engine !== 'google') {
    s.engines[engine].baseUrl = $('baseUrl').value.trim() || s.engines[engine].baseUrl;
    s.engines[engine].model = $('model').value.trim() || s.engines[engine].model;
  }
  return s;
}

$('engine').addEventListener('change', async () => {
  const selected = $('engine').value;
  const base = await loadSettings();
  $('engine').value = selected;
  renderEngine(selected, base);
});

$('saveKey').addEventListener('click', async () => {
  try {
    const base = await fetchSettings();
    const settings = collectSettings(base);
    const res = await send({ type: 'SAVE_SETTINGS', settings });
    if (!res || !res.ok) throw new Error((res && res.error) || '保存失败');
    renderEngine($('engine').value, res.settings);
    setResult(settings.keyScope === 'local' ? '配置已保存（持久保存在本机）。' : '配置已保存（仅本次会话）。');
  } catch (e) { setResult(e.message, true); }
});

$('testConnection').addEventListener('click', async () => {
  const btn = $('testConnection');
  btn.disabled = true;
  setResult('正在测试当前渠道连接…');
  try {
    const base = await fetchSettings();
    const settings = collectSettings(base);
    const res = await send({ type: 'TEST_CONNECTION', settings });
    if (!res || !res.ok) throw new Error((res && res.error) || '连接测试失败');
    setResult(`连接成功：Hello → ${res.sample || '(空译文)'}`);
  } catch (e) {
    setResult('连接失败：' + e.message, true);
  } finally { btn.disabled = false; }
});

$('clearKey').addEventListener('click', async () => {
  try {
    const base = await fetchSettings();
    const engine = $('engine').value;
    base.engines[engine].apiKey = '';
    const res = await send({ type: 'SAVE_SETTINGS', settings: base });
    if (!res || !res.ok) throw new Error((res && res.error) || '清除失败');
    $('apiKey').value = '';
    setResult('已清除当前引擎的 Key。');
  } catch (e) { setResult(e.message, true); }
});

$('translate').addEventListener('click', async () => {
  try {
    const base = await fetchSettings();
    const settings = collectSettings(base);
    await send({ type: 'SAVE_SETTINGS', settings });
    await send({ type: 'SET_TRANSLATION_STATE', state: { status: 'translating', done: 0, total: 0, message: '正在连接页面并读取文字…', error: '' } });
    $('translate').disabled = true;
    setResult('正在连接页面并读取文字…');
    const res = await tabSend({ type: 'TRANSLATE_PAGE', settings });
    if (!res || !res.ok) throw new Error((res && res.error) || '翻译失败');
    await send({ type: 'TRANSLATE_DONE', done: res.done, total: res.done, message: res.message || `翻译完成，已处理 ${res.done} 处文字` });
  } catch (e) {
    await send({ type: 'TRANSLATE_ERROR', error: e.message });
  } finally {
    $('translate').disabled = false;
  }
});

$('restore').addEventListener('click', async () => {
  try {
    const res = await tabSend({ type: 'RESTORE_PAGE' });
    if (!res || !res.ok) throw new Error((res && res.error) || '恢复失败');
    await send({ type: 'SET_TRANSLATION_STATE', state: { status: 'idle', done: 0, total: 0, message: '', error: '' } });
    setResult(res.message || '已恢复原文。');
  } catch (e) { setResult(e.message, true); }
});

loadSettings().catch(e => setResult(e.message, true));
loadTranslationState().catch(() => {});
