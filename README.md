# MyTranslate

> 仓库：[github.com/lulusiya/webTranslator](https://github.com/lulusiya/webTranslator) · MIT License

一个 Chrome / Edge 扩展：**沉浸式双语网页翻译**，但翻译引擎由**你自己的 API** 提供。
不用充值、不用买会员，配好 Key 就能用；每一分钱花在哪个模型上，由你决定。

> 目标是做一个「可自己接 API」的沉浸式翻译替代品：段落级批量翻译、译文缓存、术语表、自定义提示词，
> 换服务商只改一个下拉框。

---

## 1. 安装（不需要编译）

1. 打开 `chrome://extensions/`（Edge 是 `edge://extensions/`）
2. 右上角打开「开发者模式」
3. 点「加载已解压的扩展程序」，选择本仓库根目录（有 `manifest.json` 的那一层）
4. 工具栏出现「译」图标即安装成功

首次安装后，**先打开设置页配一个翻译服务**（见下）。

## 2. 配置你自己的 API

点扩展图标 → 右上角齿轮，进入「翻译服务」页。

### 最省事的做法：OpenAI 兼容接口

任何「OpenAI 兼容」的接口都能直接用，包括：

| 服务 | Base URL | 模型示例 |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| DeepSeek（便宜、国内可直连） | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 智谱 GLM（有免费额度） | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-flash` |
| 通义千问 DashScope | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 月之暗面 Kimi | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `Qwen/Qwen2.5-7B-Instruct` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` |
| Groq（很快） | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| Ollama 本地 | `http://localhost:11434/v1` | `qwen2.5:7b` |
| LM Studio 本地 | `http://localhost:1234/v1` | 本地模型名 |

设置页里每个「OpenAI 兼容」的卡片都有一个 **「快速填充常见服务商」** 下拉，选中就会自动填好地址和模型，
你只需要贴自己的 API Key，然后点「测试」确认通了。

### 其他服务

- **Claude / Gemini / DeepL**：直接填 Key，支持填中转（镜像）地址。
- **自定义 HTTP 接口**：完全自己拼请求，适合自建 API 或国内的翻译服务：

  | 占位符 | 含义 |
  | --- | --- |
  | `{{text}}` | 待翻译文本（多段时用换行连接） |
  | `{{texts_json}}` | 所有待翻译文本的 JSON 数组，如 `["a","b"]` |
  | `{{texts_quoted}}` | 带引号、逗号连接：`"a","b"` |
  | `{{text_url}}` | URL 编码后的文本（GET 用） |
  | `{{from}}` / `{{to}}` | 源 / 目标语言 |

  「响应文本路径」支持 `data.translations`、`result[0].text` 这种写法；留空表示响应本身就是译文。
  程序会自动在响应里找 `translations / segments / result / data` 之类的数组，所以多数接口不用特意配。

### 不用 Key 的免费接口

自带两个，但都不太可靠，**只建议用来验证扩展是否正常工作**：

- **Google 翻译（免费）**：走 `translate.googleapis.com`，国内需要代理。
- **必应翻译（实验性）**：抓微软 Edge 浏览器的内部接口，微软随时可能关掉，默认关闭。

> 如果当前选中的服务没有填 Key，扩展会临时回落到免费接口，并在页面上提示你。

## 3. 怎么用

| 操作 | 效果 |
| --- | --- |
| 点工具栏图标 →「翻译此页面」 | 双语对照翻译整页 |
| `Alt + A` | 翻译 / 还原当前页面 |
| 选中文字后点「译」小气泡 | **直接在选中位置插入译文**（点一下该译文即可移除） |
| `Alt + T` | 同上 |
| 右键 →「翻译此页面 / 翻译选中文字」 | 同上 |
| 右下角悬浮球 | 一键翻译 / 还原，显示剩余段落数 |
| 设置页 →「站点规则」 | 指定网站打开就自动翻译 |

译文默认**追加在原文下方**，可以改成「仅显示译文」（隐藏原文）、调字号/颜色/分隔线，也可以改成悬停时才翻译单段。

## 4. 省钱与质量的关键设置

在「通用设置」和「提示词与术语」里：

- **每批段落数（batchSize，默认 6）**：一次请求合并多个段落。每多合并一段，就少发一次系统提示词，
  能省一大截 token。短句为主的页面（新闻、论坛）可以调到 10~20。
- **输出格式协议**：
  - `JSON`（默认）最稳，要求模型返回 `{"translations": [...]}`；
  - `编号列表` 兼容性最好，适合小模型/老接口；
  - `逐段翻译` 最贵最慢，但绝不会串行错位，弱模型建议用它。
- **译文缓存（默认开）**：同一段文字 + 同一服务商 + 同一提示词只翻译一次，刷新页面、来回切换都不再花钱。
- **翻译范围**（设置页 → 显示与外观 → 跳过规则）：默认「只翻正文」，自动在页面里找
  `article` / `main` / `[role=main]` 等正文容器，把页面级 header / footer / aside、
  广告、Cookie、订阅框挡在外面；正文量不到全页 20% 时自动退回整页模式。
- **懒加载**（通用设置）：开启后只翻当前屏幕附近的段落，往下滚动才继续翻，最省 token。
- **侧边目录 / 导航栏**（设置页 → 显示与外观 → 跳过规则）：默认**不翻译**。
  目录栏通常只有 200px 宽，追加译文会把每个条目挤成两行；需要的话可以改成
  「追加译文」或「只显示译文（替换原文，不改变布局）」。`<nav>`、`role="navigation"`、
  以及类名/ID 含 toc / table-of-contents / breadcrumb 的容器会被自动识别。
- **术语表**：把专有名词、产品名固定译法，会拼进每次请求。
- **提示词**：可以整体替换，`{source}` / `{target}` 会在运行时替换成语言名。

## 5. 隐私

- API Key 和配置只存在 `chrome.storage.local`（本机浏览器），不会上传到任何第三方服务器。
- 翻译请求由扩展的后台 Service Worker 直接发往**你配置的服务商**。
- 「导出配置」生成的 JSON 里包含 Key，分享前请自行删除。

## 6. 目录结构

```
manifest.json              MV3 清单
_locales/                  扩展名称与描述的多语言
icons/                     图标（由 tools/make-icons.mjs 生成）
src/
  common/
    core.js                消息类型、语言表、哈希/并发/语言判定等工具
    settings.js            默认配置 + 读写（chrome.storage.local）
    prompt.js              提示词构建 + 模型输出解析（JSON / 编号列表 / 逐段）
    providers.js           各翻译服务的具体实现与配置项描述
    cache.js               IndexedDB 译文缓存
    translator.js          去重 → 查缓存 → 分批 → 限流 → 重试 → 降级 → 回写
  background/index.js      Service Worker：消息路由、右键菜单、快捷键、流式端口
  content/
    walker.js              页面段落抽取（哪些内容该翻、怎么取文本）
    render.js              译文渲染（双语 / 仅译文、加载态、错误态）
    ui.js                  悬浮球、划词气泡与面板、提示条（Shadow DOM）
    index.js               内容脚本主控：翻译流程、增量扫描、消息处理
    content.css            译文样式
  popup/                   工具栏弹窗
  options/                 设置页
tools/make-icons.mjs       图标生成脚本（无需依赖）
```

### 新增一个翻译服务

1. 在 `src/common/providers.js` 的 `FIELDS` 里描述配置项；
2. 在 `TYPES` 里加一项，实现 `async translate({ provider, texts, from, to, settings, signal, protocol })`，
   返回 `{ texts: string[], usage? }`；
3. 完成。设置页的卡片、下拉框、测试按钮都会自动出现。

## 7. 开发与测试

没有构建步骤，改完代码在扩展管理页点「重新加载」即可。

图标重新生成：

```bash
node tools/make-icons.mjs
```

## 8. 已知限制 / 后续可以做的

- 只翻译主框架（`all_frames: false`），跨域 iframe 里的内容不翻。
- 不做 PDF、字幕、输入框翻译。
- 纯 Canvas / 图片文字不处理（需要 OCR）。
- 极少数页面的段落结构很怪（块级元素和裸文本混排），可能漏翻少量文字。
- 未做多账号 / 多设备同步（配置存在本机）。

---

MIT License
