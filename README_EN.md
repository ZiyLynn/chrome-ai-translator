English | [中文](README.md)

# chrome-ai-translator

A full-page translation extension built on Chrome Manifest V3. Click Translate to automatically detect the original language of the page and translate it into Simplified Chinese, inserting a blue underlined translation beneath the original text. Supports configurable model providers, connection testing, and one-click restore of the original page.

Compatible with Chrome 156.0.8078.76 and later.

## Features

- Translates all visible text on the page by extracting text nodes while preserving the page structure.
- Shows the translation as blue underlined text beneath the original, with an option to replace the original text instead.
- Four translation providers: DeepSeek, OpenAI-compatible endpoints, Kimi / Moonshot, and the free Google Translate endpoint.
- Configurable endpoint URL, model name, and API key.
- Connection test using a minimal `Hello → Chinese` request to verify the current configuration.
- API key storage scope: current browser session only, or persistent on this device.
- Real-time translation progress (e.g. `Translating 40/120...`), retained when the popup is closed and reopened.
- One-click restore of the original page.
- Clear messages for browser internal pages and the extension store instead of attempting injection.

## Supported translation providers

| Provider | Default endpoint | Default model | Key required |
| --- | --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1/chat/completions` | `deepseek-chat` | Yes |
| OpenAI-compatible | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` | Yes |
| Kimi / Moonshot | `https://api.moonshot.cn/v1/chat/completions` | `moonshot-v1-8k` | Yes |
| Free Google Translate | `https://translate.googleapis.com/translate_a/single` | — | No |

The OpenAI-compatible provider also works with Qwen, Moonshot, Zhipu, and other services that follow the OpenAI Chat Completions format.

> The free Google Translate endpoint is unofficial. Its stability depends on network conditions and anti-bot controls, so it is not recommended for production use.

## Installation

1. Download or clone this repository.
2. Open Chrome and go to `chrome://extensions`.
3. Enable **Developer mode** in the top-right corner.
4. Click **Load unpacked**.
5. Select the repository root directory (the one containing `manifest.json`).

## Usage

1. Click the extension icon in the browser toolbar.
2. Select a translation provider.
3. Enter the endpoint URL, model name, and API key (not required for the Google provider).
4. Click **Save Key**. It is a good idea to click **Test Connection** first to verify the configuration.
5. Click **Translate Page**.
6. The popup can be closed during translation; reopening it will show the current progress or the final result.
7. Click **Restore Original** to revert the page.

## Configuration

- **Endpoint URL**: must be the full path, e.g. `https://api.deepseek.com/v1/chat/completions`. A partial URL such as `/v1` will not work.
- **Model name**: must match a model actually available to the selected provider.
- **Key scope**:
  - `Current session only`: uses `chrome.storage.session` and is cleared when the browser closes.
  - `Persistent`: uses `chrome.storage.local` and survives browser restarts.
- **Show translation**: when enabled, the original text is kept and the translation is inserted beneath it. When disabled, the original text is replaced by the translation.

## How it works

- `content.js`: walks visible text nodes in the page, skips scripts, styles, forms, code blocks, and similar elements, requests translation in batches of 20 nodes, inserts or replaces the translated nodes, and supports restoring the original.
- `service_worker.js`: handles configuration read/write, provider adaptation, error normalization, and translation state persistence.
- `popup.js`: provides the configuration UI, connection test, translation controls, and status display, refreshing progress in real time via `chrome.storage.session.onChanged`.
- The model is instructed to return a strict JSON array whose elements correspond one-to-one with the input texts.

Translation state is stored in `chrome.storage.session` with four possible values: `idle`, `translating`, `done`, and `error`. State is cleared when the browser closes; whether the API key is retained depends on the selected key scope.

## Permissions

- `activeTab`: read information about the current tab.
- `scripting`: inject `content.js` on demand when the content script has not been injected yet.
- `storage`: save configuration and translation state.
- `tabs`: locate the current active tab.
- `http://*/*`, `https://*/*`: inject scripts into regular web pages and send requests to the user-configured translation endpoint.

## FAQ

**`Could not establish connection. Receiving end does not exist.`**  
Fixed by on-demand injection. If it still occurs, refresh the current page and try again.

**Connection test returns 404**  
The endpoint URL is usually incomplete. DeepSeek must end with `/v1/chat/completions`, and the same applies to OpenAI-compatible endpoints.

**Connection test returns 401 / 403**  
Check that the API key is valid, the account has sufficient balance, and the model name is available to the current account.

**Browser internal pages cannot be translated**  
`chrome://`, `edge://`, `about:`, extension store pages, and similar URLs do not allow content script injection. Use the extension on regular web pages.

**Translation is slow**  
Pages with a lot of text are translated in batches. Reduce the page content or switch to a faster provider/model.

## Local files

```text
chrome-translator/
├── manifest.json
├── popup.html
├── popup.css
├── popup.js
├── service_worker.js
├── content.js
├── icons/
│   ├── icon16.png
│   ├── icon32.png
│   ├── icon48.png
│   └── icon128.png
├── README.md
└── README_EN.md
```

## Security note

API keys are sensitive. Choose the storage scope according to your needs and never commit a real key to a public repository. After finishing with a test token, delete it in your GitHub settings.
