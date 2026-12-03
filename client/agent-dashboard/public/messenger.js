/*!
 * Chai Shots Messenger loader
 *
 *   <script>
 *     window.ChaiShotsSettings = { app_id: "YOUR_APP_ID",
 *       // logged-in users (optional): user_id, name, email, phone, user_hash (HMAC-SHA256 of user_id from your server)
 *     };
 *   </script>
 *   <script async src="https://YOUR-DASHBOARD/messenger.js"></script>
 *
 * JavaScript API: ChaiShots('boot', settings) · ChaiShots('update', settings) · ChaiShots('shutdown')
 *                 ChaiShots('show') · ChaiShots('hide')
 * Calls made before this script loads are queued by the stub:
 *   window.ChaiShots=window.ChaiShots||function(){(ChaiShots.q=ChaiShots.q||[]).push(arguments)};
 */
(function () {
  'use strict';
  if (window.__chaiShotsLoaded) return;
  window.__chaiShotsLoaded = true;

  var script = document.currentScript || (function () {
    var all = document.getElementsByTagName('script');
    for (var i = all.length - 1; i >= 0; i--) if (/messenger\.js(\?|$)/.test(all[i].src)) return all[i];
    return null;
  })();
  var BASE = script ? new URL(script.src, location.href).origin : location.origin;

  var queued = (window.ChaiShots && window.ChaiShots.q) || [];
  var settings = window.ChaiShotsSettings || null;
  var iframe = null;
  var frameReady = false;
  var pending = [];        // messages waiting for the iframe
  var open = false;
  var layout = { position: 'right', showLauncher: true, hidden: false, preview: false, survey: false, launcher: null, side: 12, bottom: 12 };
  var bannerEl = null;     // proactive banner drawn across the top of the host page

  function send(type, extra) {
    var msg = { source: 'chai-shots-host', type: type };
    for (var k in extra || {}) msg[k] = extra[k];
    if (iframe && frameReady) iframe.contentWindow.postMessage(msg, BASE);
    else pending.push(msg);
  }

  function size() {
    if (!iframe) return;
    var s = iframe.style;
    // Inside the frame the launcher sits 12px from its corner; the frame moves so the launcher ends up
    // `side`/`bottom` px from the page edge. Phones always keep the standard spot.
    var phone = window.innerWidth < 640;
    var dx = phone ? 0 : layout.side - 12, dy = phone ? 0 : layout.bottom - 12;
    s[layout.position === 'left' ? 'left' : 'right'] = dx + 'px';
    s[layout.position === 'left' ? 'right' : 'left'] = 'auto';
    s.bottom = dy + 'px';
    if (layout.hidden || (!open && !layout.showLauncher)) { s.display = 'none'; return; }
    s.display = 'block';
    var roomW = window.innerWidth - Math.max(0, dx), roomH = window.innerHeight - Math.max(0, dy);
    if (open) {
      s.width = Math.min(roomW, 432) + 'px';
      s.height = Math.min(roomH, 696) + 'px';
    } else if (layout.survey) {
      // A survey pops up above the launcher: room for its tallest step
      s.width = Math.min(roomW, 400) + 'px';
      s.height = Math.min(roomH, 600) + 'px';
    } else if (layout.preview) {
      // A proactive message pops up above the launcher
      s.width = Math.min(roomW, Math.max(340, (layout.launcher ? layout.launcher.w : 64) + 24)) + 'px';
      s.height = '300px';
    } else {
      // Just the launcher (wider when it has a label)
      s.width = Math.min(roomW, (layout.launcher ? layout.launcher.w : 64) + 24) + 'px';
      s.height = ((layout.launcher ? layout.launcher.h : 64) + 24) + 'px';
    }
  }

  function mount(appId) {
    if (iframe) return;
    iframe = document.createElement('iframe');
    iframe.title = 'Chat with us';
    iframe.src = BASE + '/messenger/' + encodeURIComponent(appId);
    iframe.setAttribute('allow', 'clipboard-write; microphone'); // microphone: the mic button (speech to text)
    iframe.setAttribute('allowtransparency', 'true');
    var s = iframe.style;
    s.position = 'fixed'; s.bottom = '0'; s.right = '0'; s.border = '0'; s.zIndex = '2147483000';
    s.width = '88px'; s.height = '88px'; s.background = 'transparent'; s.colorScheme = 'normal'; s.display = 'none';
    (document.body || document.documentElement).appendChild(iframe);
  }

  window.addEventListener('message', function (e) {
    if (!iframe || e.source !== iframe.contentWindow || e.origin !== BASE) return;
    var d = e.data || {};
    if (d.source !== 'chai-shots') return;
    if (d.type === 'ready') {
      frameReady = true;
      iframe.contentWindow.postMessage({ source: 'chai-shots-host', type: 'boot', settings: settings, page: { url: location.href, title: document.title } }, BASE);
      while (pending.length) iframe.contentWindow.postMessage(pending.shift(), BASE);
    } else if (d.type === 'resize') {
      open = !!d.open;
      layout.position = d.position === 'left' ? 'left' : 'right';
      layout.showLauncher = d.showLauncher !== false;
      layout.hidden = !!d.hidden;
      layout.preview = !!d.preview;
      layout.survey = !!d.survey;
      var px = function (v) { v = Number(v); return isFinite(v) ? Math.max(0, Math.min(200, Math.round(v))) : 12; };
      layout.side = d.side === undefined ? 12 : px(d.side);
      layout.bottom = d.bottom === undefined ? 12 : px(d.bottom);
      var l = d.launcher;
      layout.launcher = l && isFinite(l.w) && isFinite(l.h) ? { w: Math.max(40, Math.min(360, l.w + 16)), h: Math.max(40, Math.min(80, l.h + 8)) } : null;
      size();
    } else if (d.type === 'banner') {
      showBanner(d.banner || null);
    } else if (d.type === 'tour') {
      if (!tourEl && d.tour && d.tour.steps && d.tour.steps.length) showTour(d.tour);
    }
  });

  // ── Proactive banner (the Messenger decides what to show; it's drawn here, on the host page) ──
  function showBanner(b) {
    if (bannerEl) { bannerEl.remove(); bannerEl = null; document.documentElement.style.removeProperty('--chai-shots-banner'); }
    if (!b || !b.body) return;
    var promo = b.style === 'promo';
    var el = document.createElement('div');
    el.setAttribute('role', 'status');
    var st = el.style;
    st.position = 'fixed'; st.top = '0'; st.left = '0'; st.right = '0'; st.zIndex = '2147483001';
    st.display = 'flex'; st.alignItems = 'center'; st.gap = '12px'; st.padding = '10px 16px';
    st.font = '14px/1.4 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif';
    st.background = promo ? (/^#[0-9a-f]{6}$/i.test(b.color || '') ? b.color : '#1a1a1a') : '#ffffff';
    st.color = promo ? '#ffffff' : '#1a1a1a';
    st.boxShadow = '0 1px 3px rgba(0,0,0,.12)';
    var text = document.createElement('span');
    text.style.flex = '1'; text.style.textAlign = 'center';
    text.textContent = String(b.body).replace(/\*\*(.+?)\*\*/g, '$1'); // plain text only on the host page
    el.appendChild(text);
    if (b.link && /^https?:\/\//i.test(b.link.url || '')) {
      var a = document.createElement('a');
      a.href = b.link.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.textContent = b.link.label || 'Learn more';
      a.style.color = 'inherit'; a.style.fontWeight = '600'; a.style.textDecoration = 'underline';
      a.addEventListener('click', function () { send('banner-clicked', { id: b.id }); });
      el.appendChild(a);
    }
    var x = document.createElement('button');
    x.type = 'button'; x.setAttribute('aria-label', 'Dismiss'); x.textContent = '\u2715';
    x.style.cssText = 'background:none;border:0;color:inherit;opacity:.7;cursor:pointer;font-size:14px;padding:4px';
    x.addEventListener('click', function () { showBanner(null); send('banner-dismissed', { id: b.id }); });
    el.appendChild(x);
    (document.body || document.documentElement).appendChild(el);
    bannerEl = el;
  }


  // ── Product tour: steps pointing at elements of this page ──
  var tourEl = null;
  function showTour(t) {
    var steps = t.steps.slice(0, 8), i = 0, target = null, wentPast = false;
    var color = /^#[0-9a-f]{6}$/i.test(t.color || '') ? t.color : '#1a1a1a';
    var n = parseInt(color.slice(1), 16), ink = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 160 ? '#000' : '#fff';
    var font = '14px/1.45 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif';
    var root = document.createElement('div');
    var shade = document.createElement('div');   // dims the page; with a target it's a hole around it
    var spot = document.createElement('div');
    var pop = document.createElement('div');
    pop.setAttribute('role', 'dialog');
    shade.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:2147483002';
    spot.style.cssText = 'position:fixed;border-radius:8px;box-shadow:0 0 0 9999px rgba(0,0,0,.45);z-index:2147483002;pointer-events:none;transition:all .2s';
    pop.style.cssText = 'position:fixed;z-index:2147483003;width:300px;max-width:calc(100vw - 24px);box-sizing:border-box;background:#fff;color:#1a1a1a;border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:16px;font:' + font;
    root.appendChild(shade); root.appendChild(spot); root.appendChild(pop);
    (document.body || document.documentElement).appendChild(root);
    tourEl = root;
    function close(ev) {
      root.remove(); tourEl = null;
      window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true);
      if (ev) send('tour-event', { id: t.id, event: ev });
    }
    function btn(label, primary, fn) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = label;
      b.style.cssText = primary
        ? 'border:0;border-radius:999px;padding:7px 16px;font:600 13px/1 inherit;font-family:inherit;cursor:pointer;background:' + color + ';color:' + ink
        : 'border:0;background:none;padding:7px 6px;font:13px/1 inherit;font-family:inherit;cursor:pointer;color:#666';
      b.addEventListener('click', fn); return b;
    }
    function place() {
      var r = target && target.getBoundingClientRect();
      if (!r || (!r.width && !r.height)) {
        shade.style.display = ''; spot.style.display = 'none';
        pop.style.left = Math.max(12, (window.innerWidth - pop.offsetWidth) / 2) + 'px';
        pop.style.top = Math.max(12, (window.innerHeight - pop.offsetHeight) / 2) + 'px';
        return;
      }
      shade.style.display = 'none'; spot.style.display = '';
      var pad = 6;
      spot.style.left = (r.left - pad) + 'px'; spot.style.top = (r.top - pad) + 'px';
      spot.style.width = (r.width + pad * 2) + 'px'; spot.style.height = (r.height + pad * 2) + 'px';
      var h = pop.offsetHeight, w = pop.offsetWidth, gap = 14;
      var top = r.bottom + pad + gap;
      if (top + h > window.innerHeight - 12 && r.top - pad - gap - h > 12) top = r.top - pad - gap - h;
      pop.style.top = Math.max(12, Math.min(top, window.innerHeight - h - 12)) + 'px';
      pop.style.left = Math.max(12, Math.min(r.left, window.innerWidth - w - 12)) + 'px';
    }
    function find(sel, tries, done) {
      var el = null;
      try { el = sel ? document.querySelector(sel) : null; } catch (e) { el = null; }
      if (el || !sel || tries <= 0) return done(el);
      setTimeout(function () { find(sel, tries - 1, done); }, 250); // the element may not be rendered yet
    }
    function render() {
      var s = steps[i];
      pop.innerHTML = '';
      var head = document.createElement('div'); head.style.cssText = 'display:flex;gap:8px;align-items:flex-start';
      var title = document.createElement('div'); title.style.cssText = 'flex:1;font-weight:600;font-size:15px';
      title.textContent = s.title || '';
      head.appendChild(title);
      var x = btn('\u2715', false, function () { close('dismissed'); });
      x.setAttribute('aria-label', 'Close tour'); x.style.padding = '2px 4px';
      head.appendChild(x);
      pop.appendChild(head);
      if (s.body) { var b = document.createElement('div'); b.style.cssText = 'margin-top:4px;color:#555;font-size:13.5px;white-space:pre-wrap'; b.textContent = String(s.body).replace(/\*\*(.+?)\*\*/g, '$1'); pop.appendChild(b); }
      var foot = document.createElement('div'); foot.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:14px';
      var count = document.createElement('span'); count.style.cssText = 'flex:1;font-size:12px;color:#888';
      count.textContent = (i + 1) + ' of ' + steps.length;
      foot.appendChild(count);
      if (i > 0) foot.appendChild(btn('Back', false, function () { go(i - 1); }));
      var last = i === steps.length - 1;
      foot.appendChild(btn(last ? 'Done' : 'Next', true, function () { if (last) close('completed'); else go(i + 1); }));
      pop.appendChild(foot);
      pop.style.visibility = 'hidden';
      find(s.selector, 12, function (el) {
        if (!tourEl || steps[i] !== s) return;
        target = el;
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'instant' });
        place(); pop.style.visibility = '';
      });
    }
    function go(k) {
      if (k > 0 && !wentPast) { wentPast = true; send('tour-event', { id: t.id, event: 'opened' }); }
      i = k; render();
    }
    window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    render();
  }

  // ── Element picker: the dashboard opens your page with #chaishots-pick to choose a tour step's element ──
  function selectorFor(el) {
    var esc = window.CSS && CSS.escape ? CSS.escape : function (v) { return v.replace(/[^\w-]/g, '\\$&'); };
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.documentElement) {
      if (el.id && document.querySelectorAll('#' + esc(el.id)).length === 1) { parts.unshift('#' + esc(el.id)); break; }
      var attr = ['data-tour', 'data-testid'].filter(function (a) { return el.getAttribute(a); })[0];
      if (attr) {
        var q = '[' + attr + '="' + el.getAttribute(attr).replace(/"/g, '\\"') + '"]';
        if (document.querySelectorAll(q).length === 1) { parts.unshift(q); break; }
      }
      var tag = el.tagName.toLowerCase(), k = 1, sib = el;
      while ((sib = sib.previousElementSibling)) if (sib.tagName === el.tagName) k++;
      parts.unshift(tag + ':nth-of-type(' + k + ')');
      el = el.parentElement;
    }
    return parts.join(' > ');
  }
  function startPicker() {
    var box = document.createElement('div');
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483004;border:2px solid #2563eb;background:rgba(37,99,235,.12);border-radius:4px;display:none';
    var tip = document.createElement('div');
    tip.style.cssText = 'position:fixed;top:12px;left:50%;transform:translateX(-50%);z-index:2147483005;background:#111;color:#fff;padding:8px 14px;border-radius:999px;font:13px -apple-system,Segoe UI,Roboto,sans-serif;pointer-events:none';
    tip.textContent = 'Click the element for this tour step (Esc to cancel)';
    document.body.appendChild(box); document.body.appendChild(tip);
    var cur = null;
    function over(e) {
      cur = e.target; if (cur === box || cur === tip) return;
      var r = cur.getBoundingClientRect();
      box.style.display = ''; box.style.left = r.left + 'px'; box.style.top = r.top + 'px'; box.style.width = r.width + 'px'; box.style.height = r.height + 'px';
    }
    function stop() {
      document.removeEventListener('mouseover', over, true); document.removeEventListener('click', click, true); document.removeEventListener('keydown', key, true);
      box.remove();
    }
    function click(e) {
      e.preventDefault(); e.stopPropagation();
      var sel = selectorFor(e.target);
      stop();
      if (window.opener) window.opener.postMessage({ source: 'chai-shots-picker', selector: sel }, '*');
      tip.textContent = 'Picked \u2713 \u2014 you can close this tab';
      setTimeout(function () { tip.remove(); }, 4000);
    }
    function key(e) { if (e.key === 'Escape') { stop(); tip.remove(); } }
    document.addEventListener('mouseover', over, true); document.addEventListener('click', click, true); document.addEventListener('keydown', key, true);
  }

  // Single-page apps: tell the Messenger when the URL changes (page-based proactive messages)
  var lastUrl = location.href;
  function pageChanged() {
    if (location.href === lastUrl) return;
    lastUrl = location.href;
    send('page', { page: { url: location.href, title: document.title } });
  }
  ['pushState', 'replaceState'].forEach(function (fn) {
    var orig = history[fn];
    if (typeof orig !== 'function') return;
    history[fn] = function () { var r = orig.apply(this, arguments); setTimeout(pageChanged, 0); return r; };
  });
  window.addEventListener('popstate', pageChanged);
  window.addEventListener('hashchange', pageChanged);
  window.addEventListener('resize', size);

  function boot(s) {
    settings = s || settings || {};
    if (!settings.app_id) { console.error('[Chai Shots] app_id is required'); return; }
    if (!iframe) mount(settings.app_id);
    else send('update', { settings: settings });
  }

  function api(cmd, arg) {
    switch (cmd) {
      case 'boot': boot(arg); break;
      case 'update':
        settings = Object.assign({}, settings || {}, arg || {});
        send('update', { settings: arg || {}, page: { url: location.href, title: document.title } });
        break;
      case 'shutdown':
        // e.g. on logout: forget the visitor so the next person on this device starts fresh
        settings = settings && settings.app_id ? { app_id: settings.app_id } : null;
        send('shutdown');
        break;
      case 'show': send('show'); break;
      // A checklist task can be done when your site logs an event: ChaiShots('trackEvent', 'invited_teammate')
      case 'trackEvent': if (typeof arg === 'string' && arg) send('trackEvent', { name: arg }); break;
      case 'hide': send('hide'); break;
      default: console.warn('[Chai Shots] unknown command', cmd);
    }
  }
  window.ChaiShots = api;

  function start() {
    if (location.hash === '#chaishots-pick') { startPicker(); return; } // picking only: no Messenger
    if (settings && settings.app_id) boot(settings);
    for (var i = 0; i < queued.length; i++) api.apply(null, queued[i]);
  }
  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
