/**
 * 页面内 UI：右下角悬浮球、划词翻译气泡与面板、轻提示。
 * 全部放在 Shadow DOM 里，避免被页面样式污染。
 */
(function () {
  const TN = (globalThis.TN = globalThis.TN || {});
  if (TN.ui) return;

  const Z = '2147483000';

  const CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
.wrap { position: fixed; z-index: ${Z}; }
.ball {
  position: fixed; width: 44px; height: 44px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: linear-gradient(135deg, #3b82f6, #8b5cf6);
  color: #fff; font-size: 17px; font-weight: 600; letter-spacing: 0;
  box-shadow: 0 4px 14px rgba(59,130,246,.38), 0 1px 3px rgba(0,0,0,.18);
  cursor: pointer; user-select: none; transition: transform .16s ease, box-shadow .16s ease;
  border: 0; padding: 0;
}
.ball:hover { transform: translateY(-2px) scale(1.04); }
.ball:active { transform: scale(.96); }
.ball[data-state="on"] { background: linear-gradient(135deg, #10b981, #059669); box-shadow: 0 4px 14px rgba(16,185,129,.4); }
.ball[data-busy="1"] { cursor: progress; }
.ball[data-busy="1"]::after {
  content: ""; position: absolute; inset: -4px; border-radius: 50%;
  border: 2px solid rgba(255,255,255,.85); border-top-color: transparent;
  animation: spin .8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
.ring-num {
  position: absolute; right: -6px; bottom: -6px; min-width: 18px; height: 18px;
  border-radius: 9px; background: #111827; color: #fff; font-size: 10px; line-height: 18px;
  padding: 0 5px; text-align: center; font-weight: 600; display: none;
}
.ball[data-progress="1"] .ring-num { display: block; }

.bubble {
  position: fixed; width: 30px; height: 30px; border-radius: 50%;
  background: linear-gradient(135deg, #3b82f6, #8b5cf6); color: #fff;
  display: flex; align-items: center; justify-content: center; font-size: 13px;
  box-shadow: 0 3px 10px rgba(0,0,0,.25); cursor: pointer; border: 0;
  animation: pop .14s ease-out;
}
@keyframes pop { from { transform: scale(.6); opacity: 0 } to { transform: scale(1); opacity: 1 } }

.panel {
  position: fixed; width: 400px; max-width: calc(100vw - 24px); max-height: 62vh;
  background: #fff; color: #1f2937; border-radius: 12px; overflow: hidden;
  box-shadow: 0 12px 40px rgba(0,0,0,.22), 0 2px 8px rgba(0,0,0,.12);
  display: flex; flex-direction: column; border: 1px solid rgba(0,0,0,.06);
  animation: pop .16s ease-out;
}
.panel-head {
  display: flex; align-items: center; gap: 8px; padding: 8px 10px;
  border-bottom: 1px solid #eef1f5; background: #fafbfc; flex-shrink: 0;
}
.panel-title { font-size: 12px; font-weight: 600; color: #6b7280; flex: 1; letter-spacing: .02em; }
.icon-btn {
  width: 26px; height: 26px; border-radius: 6px; border: 0; background: transparent;
  color: #6b7280; cursor: pointer; display: flex; align-items: center; justify-content: center;
}
.icon-btn:hover { background: #eef1f5; color: #111827; }
.panel-body { padding: 12px 14px 14px; font-size: 14px; line-height: 1.7; overflow: auto; white-space: pre-wrap; word-break: break-word; }
.panel-body .src { font-size: 12px; color: #9ca3af; line-height: 1.5; margin-bottom: 8px; padding-bottom: 8px; border-bottom: 1px dashed #eef1f5; max-height: 4.5em; overflow: hidden; }
.panel-body .err { color: #d93025; font-size: 13px; }
.caret::after { content: "▌"; color: #8b5cf6; animation: blink 1s step-end infinite; }
@keyframes blink { 50% { opacity: 0 } }

.toast {
  position: fixed; left: 50%; transform: translateX(-50%); bottom: 24px;
  background: rgba(17,24,39,.92); color: #fff; font-size: 13px; padding: 8px 14px;
  border-radius: 8px; box-shadow: 0 6px 20px rgba(0,0,0,.25); max-width: 70vw;
  animation: pop .16s ease-out; white-space: pre-wrap; text-align: center;
}
@media (prefers-color-scheme: dark) {
  .panel { background: #1f2328; color: #e6edf3; border-color: #30363d; }
  .panel-head { background: #23282e; border-bottom-color: #30363d; }
  .panel-body .src { border-bottom-color: #30363d; }
  .icon-btn:hover { background: #30363d; color: #e6edf3; }
}
`;

  let host = null;
  let root = null;
  let ball = null;
  let ballNum = null;
  let bubble = null;
  let panel = null;
  let toastEl = null;
  let toastTimer = 0;
  let callbacks = {};

  function ensureRoot() {
    if (root) return root;
    host = document.createElement('div');
    host.id = 'tn-ui-root';
    host.setAttribute('data-tn-ui', '1');
    host.style.cssText = 'all:initial;position:static;';
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = CSS;
    shadow.appendChild(style);
    document.documentElement.appendChild(host);
    root = shadow;
    return root;
  }

  function icon(path, size = 15) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
  }
  const ICON_CLOSE = icon('<path d="M18 6 6 18M6 6l12 12"/>');
  const ICON_COPY = icon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>');

  /* ------------------------------------------------------------- 悬浮球 */

  function makeBall() {
    const r = ensureRoot();
    ball = document.createElement('button');
    ball.className = 'ball';
    ball.type = 'button';
    ball.title = '翻译此页面 / 还原（Alt+A）';
    ball.innerHTML = '<span class="glyph">译</span><span class="ring-num"></span>';
    ballNum = ball.querySelector('.ring-num');
    ball.addEventListener('click', (e) => {
      e.stopPropagation();
      if (typeof callbacks.onToggle === 'function') callbacks.onToggle();
    });
    r.appendChild(ball);
    return ball;
  }

  function positionBall(pos) {
    if (!ball) return;
    const map = {
      'right-bottom': 'right:20px;bottom:20px;left:auto;top:auto;',
      'left-bottom': 'left:20px;bottom:20px;right:auto;top:auto;',
      'right-top': 'right:20px;top:20px;left:auto;bottom:auto;',
      'left-top': 'left:20px;top:20px;right:auto;bottom:auto;',
    };
    ball.style.cssText = map[pos] || map['right-bottom'];
  }

  const UI = (TN.ui = {});

  UI.init = function (opts) {
    callbacks = opts || {};
    if (!document.documentElement) return;
    makeBall();
    positionBall((opts && opts.ballPosition) || 'right-bottom');
  };

  UI.setBallVisible = function (visible) {
    if (!ball) return;
    ball.style.display = visible ? 'flex' : 'none';
  };

  UI.setActive = function (active) {
    if (!ball) return;
    ball.dataset.state = active ? 'on' : 'off';
    ball.title = active ? '已翻译 · 点击还原原文（Alt+A）' : '翻译此页面（Alt+A）';
    if (!active) UI.setProgress(0, 0);
  };

  UI.setBusy = function (busy) {
    if (!ball) return;
    ball.dataset.busy = busy ? '1' : '0';
  };

  UI.setProgress = function (done, total) {
    if (!ball || !ballNum) return;
    if (!total || done >= total) {
      ball.dataset.progress = '0';
      ballNum.textContent = '';
      return;
    }
    ball.dataset.progress = '1';
    ballNum.textContent = Math.max(0, total - done) > 99 ? '99+' : String(total - done);
  };

  /* --------------------------------------------------------------- 提示条 */

  UI.toast = function (msg, ms = 2200) {
    const r = ensureRoot();
    if (toastEl) toastEl.remove();
    clearTimeout(toastTimer);
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    toastEl.textContent = msg;
    r.appendChild(toastEl);
    toastTimer = setTimeout(() => {
      if (toastEl) toastEl.remove();
      toastEl = null;
    }, ms);
  };

  /* ----------------------------------------------------------- 划词气泡 */

  UI.showBubble = function (rect, onClick) {
    const r = ensureRoot();
    UI.hideBubble();
    bubble = document.createElement('button');
    bubble.className = 'bubble';
    bubble.type = 'button';
    bubble.textContent = '译';
    bubble.title = '翻译选中文字';
    const top = Math.min(window.innerHeight - 44, Math.max(8, rect.bottom + 6));
    const left = Math.min(window.innerWidth - 40, Math.max(8, rect.right - 15));
    bubble.style.cssText = `top:${top}px;left:${left}px;`;
    bubble.addEventListener('mousedown', (e) => e.preventDefault());
    bubble.addEventListener('click', (e) => {
      e.stopPropagation();
      e.preventDefault();
      onClick();
      UI.hideBubble();
    });
    r.appendChild(bubble);
  };

  UI.hideBubble = function () {
    if (bubble) {
      bubble.remove();
      bubble = null;
    }
  };

  /* ----------------------------------------------------------- 翻译面板 */

  let panelApi = null;

  UI.openPanel = function ({ text, anchorRect, title }) {
    const r = ensureRoot();
    UI.closePanel();
    UI.hideBubble();

    panel = document.createElement('div');
    panel.className = 'panel';
    panel.innerHTML = `
      <div class="panel-head">
        <div class="panel-title">${title || '划词翻译'}</div>
        <button class="icon-btn" data-act="copy" title="复制译文">${ICON_COPY}</button>
        <button class="icon-btn" data-act="close" title="关闭 (Esc)">${ICON_CLOSE}</button>
      </div>
      <div class="panel-body">
        <div class="src"></div>
        <div class="out caret"></div>
      </div>`;
    const bodyEl = panel.querySelector('.panel-body');
    const srcEl = panel.querySelector('.src');
    const outEl = panel.querySelector('.out');
    outEl.textContent = '';
    srcEl.textContent = text.length > 220 ? text.slice(0, 220) + '…' : text;

    panel.querySelector('[data-act="close"]').addEventListener('click', () => UI.closePanel());
    panel.querySelector('[data-act="copy"]').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(outEl.textContent || '');
        UI.toast('已复制');
      } catch (e) {
        UI.toast('复制失败');
      }
    });

    const place = () => {
      // 依据选区定位，并夹在视口内
      const rect = anchorRect || { top: 80, bottom: 100, left: 80, right: 200 };
      const w = Math.min(400, window.innerWidth - 24);
      let left = rect.left;
      if (left + w > window.innerWidth - 12) left = window.innerWidth - w - 12;
      left = Math.max(12, left);
      let top = rect.bottom + 10;
      panel.style.left = left + 'px';
      panel.style.top = top + 'px';
      r.appendChild(panel);
      const h = panel.getBoundingClientRect().height;
      if (top + h > window.innerHeight - 12) {
        top = Math.max(12, rect.top - h - 10);
        panel.style.top = top + 'px';
      }
    };
    place();

    panelApi = {
      setText(t, { streaming } = {}) {
        outEl.textContent = t;
        outEl.classList.toggle('caret', !!streaming);
        bodyEl.scrollTop = bodyEl.scrollHeight;
      },
      setError(msg) {
        outEl.classList.remove('caret');
        const e = document.createElement('div');
        e.className = 'err';
        e.textContent = msg;
        outEl.textContent = '';
        outEl.appendChild(e);
      },
      setLoading() {
        outEl.classList.add('caret');
        outEl.textContent = '';
      },
      element: panel,
    };
    UI.setBallVisible(false);
    return panelApi;
  };

  UI.closePanel = function () {
    if (panel) {
      panel.remove();
      panel = null;
    }
    panelApi = null;
    if (callbacks.onPanelClosed) callbacks.onPanelClosed();
  };

  UI.isPanelOpen = () => !!panel;
  UI.panel = () => panelApi;

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && UI.isPanelOpen()) UI.closePanel();
  });
})();
