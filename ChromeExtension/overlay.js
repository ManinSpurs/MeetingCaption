// Captions drawn over the captured page. Injected by the panel; receives the latest lines
// from it. Lives in a closed shadow root so the page's styles cannot change it, and moves
// into the full-screen element so captions stay visible over a full-screen video.
(() => {
  if (window.__meetingCaptionOverlay) return;
  window.__meetingCaptionOverlay = true;

  const host = document.createElement('div');
  host.setAttribute('data-meetingcaption', '');
  host.style.cssText = 'all: initial; position: fixed; z-index: 2147483647; left: 50%; bottom: 7%; transform: translateX(-50%); width: min(900px, 86vw); pointer-events: none;';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      .box { pointer-events: auto; cursor: move; user-select: none; background: rgba(12, 12, 14, 0.78); color: #fff;
        border-radius: 10px; padding: 10px 40px 10px 16px; font: 500 var(--size, 20px)/1.4 -apple-system, BlinkMacSystemFont,
        "Apple SD Gothic Neo", "Noto Sans KR", "Hiragino Sans", "Noto Sans JP", "Segoe UI", sans-serif; position: relative;
        box-shadow: 0 4px 18px rgba(0,0,0,.35); }
      .box[hidden] { display: none; }
      .line { margin: 2px 0; overflow-wrap: anywhere; }
      .original { opacity: .72; font-size: .82em; }
      .translation { color: #ffe28a; }
      .interim { opacity: .55; font-style: italic; font-size: .82em; }
      .error { color: #ff9b9b; font-size: .75em; }
      button { position: absolute; top: 6px; right: 8px; background: none; border: 0; color: #fff; opacity: .6; font-size: 18px;
        cursor: pointer; padding: 2px 6px; line-height: 1; }
      button:hover { opacity: 1; }
    </style>
    <div class="box" hidden><button title="자막 숨기기" aria-label="자막 숨기기">×</button><div class="lines"></div></div>`;
  const box = root.querySelector('.box');
  const lines = root.querySelector('.lines');
  root.querySelector('button').addEventListener('click', (e) => {
    e.stopPropagation();
    box.hidden = true;
    chrome.runtime.sendMessage({ type: 'mc-overlay-closed' }).catch(() => {});
  });

  // Drag anywhere on the box to move it.
  let drag = null;
  box.addEventListener('pointerdown', (e) => {
    if (e.target.tagName === 'BUTTON') return;
    const r = host.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    box.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    host.style.transform = 'none';
    host.style.bottom = 'auto';
    host.style.left = `${Math.max(0, Math.min(window.innerWidth - 80, e.clientX - drag.dx))}px`;
    host.style.top = `${Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.dy))}px`;
  });
  box.addEventListener('pointerup', () => { drag = null; });

  const attach = () => {
    const fs = document.fullscreenElement;
    const parent = fs && fs.tagName !== 'VIDEO' ? fs : document.documentElement;
    if (host.parentNode !== parent) parent.appendChild(host);
  };
  document.addEventListener('fullscreenchange', attach);
  attach();

  const add = (cls, text) => {
    const div = document.createElement('div');
    div.className = `line ${cls}`;
    div.textContent = text;
    lines.appendChild(div);
  };

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'mc-overlay-remove') {
      host.remove();
      window.__meetingCaptionOverlay = false;
      return;
    }
    if (message?.type !== 'mc-overlay') return;
    attach();
    box.style.setProperty('--size', `${Number(message.fontSize) || 20}px`);
    lines.textContent = '';
    for (const line of message.lines || []) {
      if (message.showOriginal || !line.translation) add('original', line.original);
      if (line.translation) add('translation', line.translation);
      if (line.error) add('error', line.error);
    }
    if (message.interim) add('interim', message.interim);
    if (message.reveal) box.hidden = false;
    if (!lines.childElementCount) box.hidden = true;
  });
})();
