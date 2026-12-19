中文 | [English](README_EN.md)

# chrome-ai-translator

一个基于 Chrome Manifest V3 的整页翻译扩展。点击翻译后，自动识别网页原文语言并译为中文，在原文下方插入蓝色下划线译文；支持多渠道模型配置、连接测试和原文恢复。

兼容 Chrome 156.0.8078.76 及以上版本。

## 功能

- 整页可见文本翻译，按文本节点提取，保留页面主体结构。
- 原文下方显示蓝色下划线译文，可切换为直接替换原文。
- 四种翻译渠道：DeepSeek、OpenAI 兼容接口、Kimi / Moonshot、谷歌翻译免费接口。
- 可配置接口地址（URL）、模型名称、API Key。
- 支持「测试连接」，用 `Hello → 中文` 的最小请求验证当前配置。
- API Key 支持「仅本次会话」和「持久保存」两种范围。
- 翻译进度实时显示（如 `正在翻译 40/120…`），关闭 popup 后重新打开仍可看到当前状态。
- 一键恢复原文。
- 对浏览器内置页面和扩展商店给出明确提示，不尝试注入。

## 支持的翻译渠道

| 渠道 | 默认接口 | 默认模型 | 是否需要 Key |
| --- | --- | --- | --- |
| DeepSeek | `https://api.deepseek.com/v1/chat/completions` | `deepseek-chat` | 是 |
| OpenAI 兼容接口 | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` | 是 |
| Kimi / Moonshot | `https://api.moonshot.cn/v1/chat/completions` | `moonshot-v1-8k` | 是 |
| 谷歌翻译免费接口 | `https://translate.googleapis.com/translate_a/single` | — | 否 |

OpenAI 兼容接口可对接通义、Moonshot、智谱等兼容 OpenAI Chat Completions 格式的服务。

> 谷歌翻译免费接口属于非官方接口，稳定性受网络与风控影响，不建议用于生产环境。

## 安装

1. 下载或克隆本仓库。
2. 打开 Chrome，访问 `chrome://extensions`。
3. 开启右上角「开发者模式」。
4. 点击「加载已解压的扩展程序」。
5. 选择本仓库根目录（包含 `manifest.json` 的目录）。

## 使用

1. 点击浏览器工具栏中的扩展图标。
2. 选择翻译引擎。
3. 填写接口地址、模型名称和 API Key（谷歌渠道无需填写）。
4. 点击「保存 Key」；建议先点「测试连接」确认配置可用。
5. 点击「开始翻译」。
6. 翻译过程中可关闭 popup，重新打开后会继续显示进度或最终结果。
7. 点击「恢复原文」可还原页面。

## 配置说明

- **接口地址**：必须填写完整路径，例如 `https://api.deepseek.com/v1/chat/completions`，不能只填到 `/v1`。
- **模型名称**：需与当前渠道实际支持的模型一致。
- **Key 范围**：
  - `仅本次会话`：使用 `chrome.storage.session`，关闭浏览器后失效。
  - `持久保存`：使用 `chrome.storage.local`，重启浏览器后仍保留。
- **显示译文**：勾选时保留原文并在下方插入译文；取消勾选时直接用译文替换原文。

## 工作原理

- `content.js`：在页面中遍历可见文本节点，跳过脚本、样式、表单、代码块等元素；按 20 个节点一批请求翻译；插入或替换译文节点，并提供恢复能力。
- `service_worker.js`：负责配置读写、翻译渠道适配、错误归一化，以及翻译状态持久化。
- `popup.js`：提供配置界面、连接测试、翻译控制和状态展示；通过 `chrome.storage.session.onChanged` 实时刷新进度。
- 模型被要求返回严格的 JSON 数组，数组元素与输入文本逐条对应。

翻译状态保存在 `chrome.storage.session` 中，包含 `idle / translating / done / error` 四种状态。浏览器关闭后状态清空，API Key 是否保留取决于所选的 Key 范围。

## 权限说明

- `activeTab`：读取当前标签页信息。
- `scripting`：在页面尚未注入内容脚本时按需注入 `content.js`。
- `storage`：保存配置与翻译状态。
- `tabs`：定位当前活动标签页。
- `http://*/*`、`https://*/*`：向普通网页注入脚本并向用户配置的翻译接口发起请求。

## 常见问题

**提示 `Could not establish connection. Receiving end does not exist.`**  
已通过按需注入修复。若仍出现，请刷新当前页面后重试。

**测试连接返回 404**  
接口地址通常没写全。DeepSeek 需要以 `/v1/chat/completions` 结尾，OpenAI 兼容接口同理。

**测试连接返回 401 / 403**  
检查 API Key 是否有效、额度是否充足，以及模型名是否属于当前账号可用范围。

**浏览器内置页面无法翻译**  
`chrome://`、`edge://`、`about:`、扩展商店等页面不允许注入内容脚本，请在普通网页使用。

**翻译速度慢**  
整页文字较多时会分批调用接口。可以减少页面内容，或换用响应更快的渠道/模型。

## 本地文件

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

## 安全提示

API Key 属于敏感信息。请按实际需要选择存储范围，不要将真实 Key 提交到公开仓库。用完测试 Token 后建议及时在 GitHub 设置中删除。
