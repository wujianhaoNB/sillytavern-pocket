/* ==========================================================================
   pocket-mobile.js —— 在酒馆页面里补交互：抽屉、键盘、回前台重连
   只操作 DOM，不改酒馆逻辑
   ========================================================================== */
(function () {
  'use strict';

  if (window.__pocketMobileReady) return;
  window.__pocketMobileReady = true;

  /* ---------- 1. 遮罩层 ---------- */
  var scrim = document.createElement('div');
  scrim.id = 'pocket-scrim';
  scrim.addEventListener('click', closeAllDrawers);
  document.addEventListener('DOMContentLoaded', function () {
    document.body.appendChild(scrim);
  });
  if (document.body) document.body.appendChild(scrim);

  function isOpen(el) {
    return el && el.classList.contains('openDrawer');
  }

  function closeAllDrawers() {
    ['left-nav-panel', 'right-nav-panel'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.classList.remove('openDrawer');
    });
    scrim.classList.remove('show');
  }

  function syncScrim() {
    var l = isOpen(document.getElementById('left-nav-panel'));
    var r = isOpen(document.getElementById('right-nav-panel'));
    scrim.classList.toggle('show', l || r);
  }

  /* ---------- 2. 监听酒馆自己的抽屉开关 ---------- */
  function watchDrawers() {
    ['left-nav-panel', 'right-nav-panel'].forEach(function (id) {
      var el = document.getElementById(id);
      if (!el) return;
      new MutationObserver(syncScrim).observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
    });
  }

  /* ---------- 3. 键盘：输入框贴住可视区 ---------- */
  function watchKeyboard() {
    if (!window.visualViewport) return;
    var form = document.getElementById('form_sheld');
    if (!form) return;

    function onResize() {
      var vv = window.visualViewport;
      var overlap = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      form.style.transform = overlap > 0 ? 'translateY(-' + overlap + 'px)' : 'translateY(0)';
      // 输入时把最后一条消息顶上来
      if (overlap > 0) {
        var chat = document.getElementById('chat');
        if (chat) chat.scrollTop = chat.scrollHeight;
      }
    }

    window.visualViewport.addEventListener('resize', onResize);
    window.visualViewport.addEventListener('scroll', onResize);
    onResize();
  }

  /* ---------- 4. 双击标题回到顶部 ---------- */
  function bindDoubleTap() {
    var header = document.getElementById('top-bar') || document.body;
    var last = 0;
    header.addEventListener('click', function (e) {
      var now = Date.now();
      if (now - last < 300 && !e.target.closest('button, .menu_button, input, textarea')) {
        var chat = document.getElementById('chat');
        if (chat) chat.scrollTo({ top: 0, behavior: 'smooth' });
      }
      last = now;
    });
  }

  /* ---------- 5. 从后台回来：探活本地服务 ---------- */
  function watchForeground() {
    var lastHidden = 0;
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { lastHidden = Date.now(); return; }
      if (Date.now() - lastHidden < 4000) return;
      fetch('/version', { cache: 'no-store' }).catch(function () {
        // 服务被系统挂起过，重载一次页面即可恢复
        location.reload();
      });
    });
  }

  /* ---------- 6. 输入框自适应高度 ---------- */
  function autosizeTextarea() {
    var ta = document.getElementById('send_textarea');
    if (!ta) return;
    ta.addEventListener('input', function () {
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, window.innerHeight * 0.34) + 'px';
    });
  }

  function boot() {
    watchDrawers();
    watchKeyboard();
    bindDoubleTap();
    watchForeground();
    autosizeTextarea();
    // 每次打开右面板（设置）时，把遮罩一起点亮
    setInterval(syncScrim, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
