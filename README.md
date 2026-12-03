# MyTranslate

一个可以自己配 API 的网页翻译扩展：看英文页面时原文下面直接跟着译文，选中一段话也能就地插一条翻译。

![演示](docs/demo.gif)

> 动图是扩展的真实运行效果，页面用的是 Anthropic 的 [Interpretability](https://www.anthropic.com/research/team/interpretability)。为了不消耗 API 额度，演示里的译文由本地 mock 接口提供，原文和译文词表在 `tools/demo-translations.json`。

## 能做什么

- 双语对照翻译整页，也可以切成「只显示译文」
- 只翻正文：自动找 `article` / `main` 之类的容器，导航、页脚、广告、订阅框不碰
- 段落级批量请求 + 本地缓存，同一段文字只翻一次
- 划词翻译直接插进页面，不弹面板；点一下译文就能删掉
- 目录栏这类窄地方默认不翻，也可以设成只显示译文
- 插译文前看父级布局，grid / flex 页面上不会被挤成一列

## 装上去

1. 下载或 clone 这个仓库
2. 打开 `chrome://extensions/`（Edge 是 `edge://extensions/`）
3. 右上角打开「开发者模式」
4. 点「加载已解压的扩展程序」，选仓库根目录（有 `manifest.json` 的那一层）

装好之后先配一个翻译服务，否则点翻译会提示你还没填 key。

## 配一个翻译服务

点工具栏图标 → 右上角齿轮进设置页 → 「翻译服务」。

### 最省事：OpenAI 兼容接口

找到「大模型接口（OpenAI 兼容）」这张卡片，在「快速填充常见服务商」里选一家，地址和模型名会自动填好，你只要贴自己的 API Key，然后点「测试」看能不能出译文。

常见的几家：

| 服务 | Base URL | 模型示例 |
| --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o-mini` |
| DeepSeek | `https://api.deepseek.com/v1` | `deepseek-chat` |
| 智谱 GLM | `https://open.bigmodel.cn/api/paas/v4` | `glm-4-flash` |
| 通义千问 DashScope | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-plus` |
| 月之暗面 Kimi | `https://api.moonshot.cn/v1` | `moonshot-v1-8k` |
| 硅基流动 | `https://api.siliconflow.cn/v1` | `Qwen/Qwen2.5-7B-Instruct` |
| OpenRouter | `https://openrouter.ai/api/v1` | `openai/gpt-4o-mini` |
| Groq | `https://api.groq.com/openai/v1` | `llama-3.3-70b-versatile` |
| Ollama 本地 | `http://localhost:11434/v1` | `qwen2.5:7b` |
| LM Studio 本地 | `http://localhost:1234/v1` | 本地模型名 |

本地模型（Ollama、LM Studio）把鉴权方式改成「不发送 Key」就能用。

### 其他服务

Claude、Gemini、DeepL 都是填 key 就能用，支持填中转/镜像地址。

自定义 HTTP 接口适合自建 API 或者国内的翻译服务，请求体和响应路径都能自己拼：

| 占位符 | 含义 |
| --- | --- |
| `{{text}}` | 待翻译文本（多段时换行连接） |
| `{{texts_json}}` | 文本数组，如 `["a","b"]` |
| `{{texts_quoted}}` | 带引号逗号连接：`"a","b"` |
| `{{text_url}}` | URL 编码后的文本 |
| `{{from}}` / `{{to}}` | 源语言 / 目标语言 |

响应路径支持 `data.translations`、`result[0].text` 这种写法，留空表示响应本身就是译文。程序也会自动在响应里找 `translations`、`segments`、`result` 这类数组，多数接口不用配。

### 没有 key 的情况

自带两个免费接口：Google 翻译（国内需要能访问 Google）和必应翻译（抓的微软 Edge 内部接口，随时可能失效，默认关着）。当前选中的服务如果没填 key，会临时落到免费接口上并弹个提示。

## 怎么用

| 操作 | 效果 |
| --- | --- |
| 点工具栏图标 →「翻译此页面」 | 双语对照翻译整页 |
| `Alt + A` | 翻译 / 还原当前页面 |
| 选中文字后点旁边的「译」 | 就地在段落后面插入译文 |
| `Alt + T` | 同上 |
| 右键菜单 | 翻译页面 / 翻译选中文字 / 打开设置 |
| 右下角悬浮球 | 一键翻译或还原，角标显示还有多少段在翻 |

快捷键可以在 `chrome://extensions/shortcuts` 改。

几个细节：

- 译文默认在原文下方（带一条细虚线分隔），也可以在设置里改成「只显示译文」
- 划词插入的译文左边有一道蓝竖线，点一下就删掉
- 翻译失败的译文是红字，点一下会重试
- 页面往下滚出新内容（无限滚动、SPA 切页）会自动接着翻

## 设置里值得调的几项

不是全部，只挑会影响体验和花费的：

- **每批段落数**（默认 6）：一次请求合并几段文本。短句多的页面调到 10~20 更省 token。
- **输出协议**：JSON（默认，最稳）／ 编号列表（兼容性最好）／ 逐段（弱模型用，最贵但不会错位）。
- **翻译范围**：默认只翻正文，自动找 `article` / `main` 之类的容器；找不到就退回整页。正文量不到全页 20% 时也会退回整页。
- **懒加载**：打开后只翻当前屏幕附近，往下滚才继续，最省 token。
- **目录栏 / 导航栏**：不翻译（默认）／ 追加译文 ／ 只显示译文。
- **术语表**：固定专有名词的译法，会拼进每次请求的提示词。
- **系统提示词**：可以整体替换，`{source}`、`{target}` 会在运行时换成语言名。

## 常见问题

**翻译报 401 / 403**
key 不对，或者 Base URL 和 key 不是同一家的。注意有些中转站要求地址带或不带 `/v1`。

**报 429**
限流或者额度用完了。把「并发请求数」调到 1，或者换一个服务。

**报「接口返回的不是合法 JSON」**
有些「兼容」接口会把响应包成 SSE 或者多塞几句话。把输出协议换成「编号列表」通常就好了。

**有些段落没被翻译**
可能是代码块、隐藏元素、本来就是目标语言，或者被「只翻正文」排除了。可以在设置里把翻译范围改成整页对比一下。

**换了模型，译文全变了**
缓存是按「服务商 + 模型 + 语言 + 提示词」做的键，动了任何一项都会重新翻译，这是正常的。

**key 存在哪**
`chrome.storage.local`，只在你自己这台机器的浏览器里。翻译请求由扩展的 service worker 直接发给你配的服务商，中间没有我的服务器。用「导出配置」的时候注意文件里包含 key，别随手发给别人。

**能翻译 PDF、视频字幕、图片文字吗**
不能，目前只处理普通网页里的文字。

## 目录结构

```
manifest.json          MV3 清单
_locales/              扩展名与描述的多语言
icons/                 图标（tools/make-icons.mjs 生成）
docs/demo.gif          演示动图（tools/make-demo.mjs 录制）
src/
  common/
    core.js            消息类型、语言表、哈希、并发控制等工具
    settings.js        默认配置与读写（chrome.storage.local）
    prompt.js          提示词组装 + 模型输出解析
    providers.js       各翻译服务的请求实现与配置项描述
    cache.js           IndexedDB 译文缓存
    translator.js      去重 → 查缓存 → 分批 → 限流 → 重试 → 降级 → 回写
  background/index.js  Service Worker：消息路由、右键菜单、快捷键、流式端口
  content/
    walker.js          页面段落抽取（哪些内容该翻、文本怎么取）
    render.js          译文渲染（双语 / 仅译文、加载态、错误态）
    ui.js              悬浮球、划词小气泡、面板（Shadow DOM）
    index.js           内容脚本主控
    content.css        译文样式
  popup/               工具栏弹窗
  options/             设置页
tests/                 测试脚本
tools/make-icons.mjs   图标生成
tools/make-demo.mjs    演示动图录制脚本
tools/demo-translations.json  演示用的译文词表
```

### 加一个翻译服务

在 `src/common/providers.js` 里：

1. `FIELDS` 里加一项，描述这个服务需要哪些配置（会直接渲染成设置页的表单项）
2. `TYPES` 里加一项，实现 `translate({ provider, texts, from, to, settings, signal, protocol })`，返回 `{ texts: string[], usage? }`

设置页的卡片、下拉框、测试按钮都会自动出现。

## 开发和测试

仓库根目录就是扩展本体，没有打包步骤。改完代码在 `chrome://extensions/` 点「重新加载」，再刷新页面。

测试脚本要装一下依赖：

```bash
npm install
npm test             # jsdom 单元测试：提示词解析、段落抽取、译文渲染、服务商请求、正文识别
npm run test:chrome  # 真实 Chrome 端到端：插入位置、目录栏、懒加载、缓存、完整用户流程
npm run test:all     # 全部
```

Chrome 端测试默认用 `C:/Program Files/Google/Chrome/Application/chrome.exe`，别的系统或用的是 Chromium / Edge 的话，设个环境变量：

```bash
set CHROME_PATH=D:\Program Files\Google\Chrome\Application\chrome.exe
```

端到端测试会启动一个本地 mock 的 OpenAI 兼容接口，不需要外网，也不会消耗任何额度。目前一共 178 项断言。

重新生成图标：

```bash
npm run icons                  # 输出 icons/16|32|48|128.png
npm run icons -- --preview     # 顺便在终端打印 ASCII 预览，方便调小尺寸辨识度
```

重新录制演示动图（需要能访问那个页面，会启动 Chrome、本地 mock 接口，不会花任何额度）：

```bash
npm run demo
```

## License

MIT
