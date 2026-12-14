const DEFAULT_SETTINGS = {
  engine: 'deepseek',
  engines: {
    deepseek: {
      baseUrl: 'https://api.deepseek.com/v1/chat/completions',
      apiKey: '',
      model: 'deepseek-chat',
      label: 'DeepSeek'
    },
    openai: {
      baseUrl: 'https://api.openai.com/v1/chat/completions',
      apiKey: '',
      model: 'gpt-4o-mini',
      label: 'OpenAI 兼容接口'
    },
    kimi: {
      baseUrl: 'https://api.moonshot.cn/v1/chat/completions',
      apiKey: '',
      model: 'moonshot-v1-8k',
      label: 'Kimi / Moonshot'
    },
    google: {
      baseUrl: 'https://translate.googleapis.com/translate_a/single',
      apiKey: '',
      model: '',
      label: '谷歌翻译（免费接口）'
    }
  },
  targetLang: 'zh-CN',
  sourceLang: 'auto',
  showUnderTranslation: true,
  keyScope: 'session'
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

async function getSettings() {
  const local = await chrome.storage.local.get('settings');
  const session = await chrome.storage.session.get('settings');
  const base = clone(DEFAULT_SETTINGS);
  const localSettings = local.settings || {};
  // 持久保存模式下，local 是权威来源，忽略可能残留的会话级配置
  const sessionSettings = localSettings.keyScope === 'local' ? {} : (session.settings || {});
  const merged = { ...base, ...localSettings, ...sessionSettings };
  merged.engines = { ...base.engines, ...(localSettings.engines || {}), ...(sessionSettings.engines || {}) };
  for (const key of Object.keys(merged.engines)) {
    merged.engines[key] = { ...base.engines[key], ...merged.engines[key] };
  }
  return merged;
}

function normalizeSettings(input) {
  const s = clone(DEFAULT_SETTINGS);
  if (!input || typeof input !== 'object') return s;
  s.engine = typeof input.engine === 'string' && s.engines[input.engine] ? input.engine : s.engine;
  s.targetLang = input.targetLang || s.targetLang;
  s.sourceLang = input.sourceLang || s.sourceLang;
  s.showUnderTranslation = input.showUnderTranslation !== false;
  s.keyScope = input.keyScope === 'local' ? 'local' : 'session';
  const incoming = input.engines || {};
  for (const key of Object.keys(s.engines)) {
    const e = incoming[key] || {};
    s.engines[key] = {
      ...s.engines[key],
      baseUrl: typeof e.baseUrl === 'string' && e.baseUrl ? e.baseUrl : s.engines[key].baseUrl,
      model: typeof e.model === 'string' ? e.model : s.engines[key].model,
      apiKey: typeof e.apiKey === 'string' ? e.apiKey : ''
    };
  }
  return s;
}

async function saveSettings(settings) {
  const s = normalizeSettings(settings);
  const local = await chrome.storage.local.get('settings');
  const existing = normalizeSettings(local.settings);
  if (s.keyScope === 'session') {
    await chrome.storage.session.set({ settings: s });
    for (const key of Object.keys(existing.engines)) existing.engines[key].apiKey = '';
    await chrome.storage.local.set({ settings: existing });
  } else {
    await chrome.storage.session.set({ settings: null });
    await chrome.storage.local.set({ settings: s });
  }
  return s;
}

function chunkArray(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

function buildPrompt(texts, sourceLang, targetLang) {
  const src = sourceLang === 'auto' ? '自动识别原文语言' : `原文语言：${sourceLang}`;
  return [
    '你是专业网页翻译引擎。请逐条翻译用户给出的文本数组。',
    `目标语言：${targetLang}。${src}。`,
    '必须返回严格的 JSON 数组，数组长度与输入一致，每个元素是与输入一一对应的译文字符串。',
    '只输出 JSON 数组，不要 Markdown、解释或额外字段。保留原有换行、链接与代码样式标记。',
    '',
    JSON.stringify(texts)
  ].join('\n');
}

function parseArrayResponse(text) {
  if (!text || typeof text !== 'string') throw new Error('模型返回为空');
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end < 0 || end <= start) throw new Error('无法解析模型返回的 JSON 数组');
  let arr;
  try {
    arr = JSON.parse(cleaned.slice(start, end + 1));
  } catch (e) {
    throw new Error('模型返回的 JSON 格式无效：' + e.message);
  }
  if (!Array.isArray(arr)) throw new Error('模型返回不是数组');
  return arr.map(v => (v == null ? '' : String(v)));
}

async function fetchChatCompletion(cfg, messages) {
  const resp = await fetch(cfg.baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${cfg.apiKey}`
    },
    body: JSON.stringify({
      model: cfg.model,
      messages,
      temperature: 0.2,
      stream: false
    })
  });
  const raw = await resp.text();
  if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${raw.slice(0, 300)}`);
  let data;
  try { data = JSON.parse(raw); } catch { throw new Error('接口返回不是 JSON：' + raw.slice(0, 200)); }
  const content = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
  if (typeof content !== 'string') throw new Error('接口返回缺少 choices[0].message.content');
  return content;
}

async function translateByChat(cfg, texts, sourceLang, targetLang) {
  const prompt = buildPrompt(texts, sourceLang, targetLang);
  const content = await fetchChatCompletion(cfg, [
    { role: 'system', content: '你是严格输出 JSON 数组的网页翻译引擎。' },
    { role: 'user', content: prompt }
  ]);
  const arr = parseArrayResponse(content);
  if (arr.length !== texts.length) throw new Error(`译文数量不匹配：期望 ${texts.length}，实际 ${arr.length}`);
  return arr;
}

async function translateByGoogle(cfg, texts, sourceLang, targetLang) {
  const results = [];
  for (const text of texts) {
    const url = new URL(cfg.baseUrl);
    url.searchParams.set('client', 'gtx');
    url.searchParams.set('sl', sourceLang === 'auto' ? 'auto' : sourceLang);
    url.searchParams.set('tl', targetLang);
    url.searchParams.set('dt', 't');
    url.searchParams.set('q', text);
    const resp = await fetch(url.toString());
    if (!resp.ok) throw new Error(`Google 翻译 HTTP ${resp.status}`);
    const data = await resp.json();
    const parts = Array.isArray(data) && Array.isArray(data[0]) ? data[0] : [];
    results.push(parts.map(p => p && p[0] ? p[0] : '').join(''));
  }
  return results;
}

async function translateBatch(texts, settings) {
  if (!texts.length) return [];
  const cfg = settings.engines[settings.engine];
  if (!cfg) throw new Error('未选择有效的翻译引擎');
  if (settings.engine === 'google') return translateByGoogle(cfg, texts, settings.sourceLang, settings.targetLang);
  if (!cfg.apiKey) throw new Error(`${cfg.label} 的 API Key 未配置`);
  return translateByChat(cfg, texts, settings.sourceLang, settings.targetLang);
}

const IDLE_TRANSLATION_STATE = { status: 'idle', done: 0, total: 0, message: '', error: '' };

async function getTranslationState() {
  const data = await chrome.storage.session.get('translationState');
  return { ...IDLE_TRANSLATION_STATE, ...(data.translationState || {}) };
}

async function setTranslationState(patch) {
  const state = { ...await getTranslationState(), ...patch };
  await chrome.storage.session.set({ translationState: state });
  return state;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message.type) {
        case 'GET_SETTINGS':
          sendResponse({ ok: true, settings: await getSettings() });
          break;
        case 'SAVE_SETTINGS':
          sendResponse({ ok: true, settings: await saveSettings(message.settings) });
          break;
        case 'TEST_CONNECTION': {
          const settings = message.settings ? normalizeSettings(message.settings) : await getSettings();
          const result = await translateBatch(['Hello'], settings);
          sendResponse({ ok: true, sample: result[0] || '' });
          break;
        }
        case 'GET_TRANSLATION_STATE':
          sendResponse({ ok: true, state: await getTranslationState() });
          break;
        case 'SET_TRANSLATION_STATE':
          sendResponse({ ok: true, state: await setTranslationState(message.state || {}) });
          break;
        case 'TRANSLATE_PROGRESS':
          await setTranslationState({
            status: 'translating',
            done: message.done || 0,
            total: message.total || 0,
            message: `正在翻译 ${message.done || 0}/${message.total || 0}…`,
            error: ''
          });
          sendResponse({ ok: true });
          break;
        case 'TRANSLATE_DONE':
          await setTranslationState({
            status: 'done',
            done: message.done || 0,
            total: message.total || 0,
            message: message.message || `翻译完成，已处理 ${message.done || 0} 处文字`,
            error: ''
          });
          sendResponse({ ok: true });
          break;
        case 'TRANSLATE_ERROR':
          await setTranslationState({
            status: 'error',
            message: '翻译失败：' + (message.error || '未知错误'),
            error: message.error || '未知错误'
          });
          sendResponse({ ok: true });
          break;
        case 'TRANSLATE': {
          if (!Array.isArray(message.texts)) throw new Error('texts 必须是数组');
          const settings = message.settings ? normalizeSettings(message.settings) : await getSettings();
          const chunks = chunkArray(message.texts, 20);
          const translated = [];
          for (const chunk of chunks) {
            translated.push(...await translateBatch(chunk, settings));
          }
          sendResponse({ ok: true, texts: translated });
          break;
        }
        default:
          sendResponse({ ok: false, error: '未知消息类型：' + message.type });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err && err.message ? err.message : String(err) });
    }
  })();
  return true;
});
