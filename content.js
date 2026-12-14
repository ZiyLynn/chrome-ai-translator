(() => {
  if (window.__browserTranslatorLoaded) return;
  window.__browserTranslatorLoaded = true;

  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'CANVAS', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'CODE', 'PRE', 'IFRAME', 'BUTTON']);
  const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TD', 'TH', 'SPAN', 'A', 'LABEL', 'B', 'I', 'EM', 'STRONG', 'SMALL', 'FIGCAPTION', 'BLOCKQUOTE', 'SUMMARY', 'TITLE']);

  function isTranslationNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return false;
    const el = node;
    return el.dataset && (el.dataset.btTranslation === 'true' || el.dataset.btWrapper === 'true' || el.getAttribute('data-bt-translation') === 'true');
  }

  function isVisible(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (isTranslationNode(el)) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0 || rect.top > 0 || rect.left > 0;
  }

  function collectTextNodes() {
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const text = node.nodeValue || '';
        if (!text.trim()) return NodeFilter.FILTER_REJECT;
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (parent.closest('[data-bt-translation=\"true\"], [data-bt-wrapper=\"true\"]')) return NodeFilter.FILTER_REJECT;
        let p = parent;
        while (p && p !== document.body) {
          if (SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
          p = p.parentElement;
        }
        if (!isVisible(parent)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    return nodes;
  }

  function createTranslationSpan(text) {
    const span = document.createElement('span');
    span.dataset.btTranslation = 'true';
    span.textContent = text;
    span.setAttribute('style', [
      'display:inline',
      'color:#1a56db',
      'text-decoration:underline',
      'text-decoration-color:#1a56db',
      'text-underline-offset:2px',
      'margin-left:6px',
      'font-style:normal',
      'font-weight:inherit',
      'line-height:inherit'
    ].join(';'));
    return span;
  }

  function applyTranslations(pairs, showOriginal) {
    for (const { node, translation } of pairs) {
      if (!node || !node.parentNode || !translation) continue;
      if (node.parentNode.dataset && node.parentNode.dataset.btWrapper === 'true') continue;
      if (!showOriginal) {
        const span = createTranslationSpan(translation);
        span.dataset.btReplaced = 'true';
        span.dataset.btOriginal = node.nodeValue;
        node.parentNode.replaceChild(span, node);
        continue;
      }
      const wrapper = document.createElement('span');
      wrapper.dataset.btWrapper = 'true';
      wrapper.setAttribute('style', 'display:inline;font:inherit;');
      const original = document.createTextNode(node.nodeValue);
      const translated = createTranslationSpan(translation);
      wrapper.appendChild(original);
      wrapper.appendChild(translated);
      node.parentNode.replaceChild(wrapper, node);
    }
  }

  function restoreOriginal() {
    const wrappers = document.querySelectorAll('[data-bt-wrapper=\"true\"]');
    wrappers.forEach(wrapper => {
      const parent = wrapper.parentNode;
      if (!parent) return;
      const text = wrapper.childNodes[0] ? wrapper.childNodes[0].nodeValue : '';
      parent.replaceChild(document.createTextNode(text), wrapper);
      parent.normalize();
    });
    const replaced = document.querySelectorAll('[data-bt-replaced=\"true\"]');
    replaced.forEach(span => {
      const parent = span.parentNode;
      if (!parent) return;
      const original = span.dataset.btOriginal;
      if (typeof original === 'string') parent.replaceChild(document.createTextNode(original), span);
    });
    return wrappers.length + replaced.length;
  }

  function send(message) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage(message, response => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          resolve(response);
        });
      } catch (e) { reject(e); }
    });
  }

  async function translatePage(settings) {
    const t0 = Date.now();
    const nodes = collectTextNodes();
    if (!nodes.length) return { done: 0, message: '页面没有可翻译的可见文本' };
    notifyProgress(0, nodes.length);
    const texts = nodes.map(n => n.nodeValue.trim());
    const batchSize = 20;
    const pairs = [];
    for (let i = 0; i < nodes.length; i += batchSize) {
      const sliceNodes = nodes.slice(i, i + batchSize);
      const sliceTexts = sliceNodes.map(n => n.nodeValue.trim());
      let response;
      try {
        response = await send({
          type: 'TRANSLATE',
          texts: sliceTexts,
          settings
        });
      } catch (e) {
        throw new Error('翻译请求失败：' + e.message);
      }
      if (!response || !response.ok) throw new Error((response && response.error) || '未知翻译错误');
      const translated = response.texts || [];
      if (translated.length !== sliceTexts.length) throw new Error('返回的译文数量与原文数量不一致');
      sliceNodes.forEach((node, idx) => {
        if (translated[idx] && translated[idx] !== sliceTexts[idx]) pairs.push({ node, translation: translated[idx] });
      });
      notifyProgress(Math.min(i + sliceNodes.length, nodes.length), nodes.length);
    }
    const showUnder = settings && settings.showUnderTranslation !== false;
    applyTranslations(pairs, showUnder);
    return {
      done: nodes.length,
      elapsed: Date.now() - t0,
      message: `翻译完成，已处理 ${nodes.length} 处文字`
    };
  }

  function notifyProgress(done, total) {
    chrome.runtime.sendMessage({ type: 'TRANSLATE_PROGRESS', done, total }).catch(() => {});
  }

  function notifyDone(result) {
    chrome.runtime.sendMessage({ type: 'TRANSLATE_DONE', done: result.done, total: result.done, message: result.message }).catch(() => {});
  }

  function notifyError(error) {
    chrome.runtime.sendMessage({ type: 'TRANSLATE_ERROR', error }).catch(() => {});
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    (async () => {
      try {
        if (message.type === 'PING') {
          sendResponse({ ok: true });
          return;
        }
        if (message.type === 'TRANSLATE_PAGE') {
          const result = await translatePage(message.settings);
          notifyDone(result);
          sendResponse({ ok: true, ...result });
        } else if (message.type === 'RESTORE_PAGE') {
          const count = restoreOriginal();
          sendResponse({ ok: true, done: count, message: `已恢复 ${count} 处原文` });
        } else {
          sendResponse({ ok: false, error: '未知消息类型：' + message.type });
        }
      } catch (err) {
        const error = err && err.message ? err.message : String(err);
        if (message.type === 'TRANSLATE_PAGE') notifyError(error);
        sendResponse({ ok: false, error });
      }
    })();
    return true;
  });
})();
