/**
 * Code that runs inside the preview frame, before the project's own scripts.
 *
 * The frame has no access to SUSI: it is sandboxed without a shared origin and has its own strict
 * content policy. This script gives the project what such a frame lacks (saved data, links between
 * pages) and, for a test, uses the page like a visitor and reports what it saw.
 *
 * Both parts are plain strings because they are written into the preview document.
 */

export const PREVIEW_RUNTIME = String.raw`
(function () {
  'use strict';
  var CONFIG = __SUSI_CONFIG__;
  var errors = [];
  var effects = 0;
  var susi = { config: CONFIG, errors: errors, effect: function () { effects++; }, effects: function () { return effects; } };

  function send(type, data) {
    var message = Object.assign({}, data || {}, { susiPreview: CONFIG.nonce, type: type });
    try { parent.postMessage(message, '*'); } catch (error) { /* The value could not be copied. */ }
  }
  susi.send = send;

  // ── Saved data ──
  function storage(kind) {
    var data = new Map(Object.entries((CONFIG.storage && CONFIG.storage[kind]) || {}));
    function changed() {
      effects++;
      send('storage', { kind: kind, data: Object.fromEntries(data) });
    }
    var api = {
      getItem: function (key) { return data.has(String(key)) ? data.get(String(key)) : null; },
      setItem: function (key, value) { data.set(String(key), String(value)); changed(); },
      removeItem: function (key) { if (data.delete(String(key))) changed(); },
      clear: function () { data.clear(); changed(); },
      key: function (index) { var keys = Array.from(data.keys()); return index < keys.length ? keys[index] : null; }
    };
    Object.defineProperty(api, 'length', { configurable: true, get: function () { return data.size; } });
    return new Proxy(api, {
      get: function (target, key) { return key in target ? target[key] : data.get(String(key)); },
      set: function (target, key, value) { target.setItem(key, value); return true; },
      deleteProperty: function (target, key) { target.removeItem(key); return true; },
      has: function (target, key) { return key in target || data.has(String(key)); },
      ownKeys: function () { return Array.from(data.keys()); },
      getOwnPropertyDescriptor: function (target, key) {
        return data.has(String(key)) ? { value: data.get(String(key)), writable: true, enumerable: true, configurable: true } : undefined;
      }
    });
  }
  function define(target, name, value) {
    try { Object.defineProperty(target, name, { configurable: true, value: value }); } catch (error) { /* Keep the browser's own version. */ }
  }
  define(window, 'localStorage', storage('local'));
  define(window, 'sessionStorage', storage('session'));
  var cookies = new Map();
  try {
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: function () { return Array.from(cookies).map(function (entry) { return entry[0] + '=' + entry[1]; }).join('; '); },
      set: function (text) { var pair = String(text).split(';')[0].split('='); cookies.set(pair[0].trim(), pair.slice(1).join('=').trim()); }
    });
  } catch (error) { /* Not needed by most projects. */ }

  // ── The app around the project, and other computers ──
  ['ipc', 'external', '__TAURI__', '__TAURI_METADATA__', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'].forEach(function (name) {
    if (name in window) define(window, name, undefined);
  });
  if (window.chrome && window.chrome.webview) define(window.chrome, 'webview', undefined);

  // ── Things a preview cannot do for real ──
  function notice(text) { effects++; send('notice', { text: String(text).slice(0, 300) }); }
  window.open = function (url) { external(url); return null; };
  var clipboard = '';
  define(navigator, 'clipboard', {
    writeText: function (text) { clipboard = String(text); effects++; return Promise.resolve(); },
    readText: function () { return Promise.resolve(clipboard); }
  });
  if (CONFIG.job) {
    // Nobody is there to answer a question, print or pick a file during a test.
    window.alert = function (text) { notice(text === undefined ? '' : text); };
    window.confirm = function (text) { notice(text || 'Confirmed'); return true; };
    window.prompt = function (text, fallback) { notice(text || ''); return fallback === undefined ? 'Test' : String(fallback); };
    window.print = function () { effects++; };
    var clickField = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () { if (this.type === 'file') effects++; else clickField.call(this); };
    var clickLink = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () { if (this.isConnected) clickLink.call(this); else effects++; };
    // Real focus would take the keyboard away from the person who is typing in SUSI, so it is only played.
    var focused = null;
    var play = function (type, target, other, bubbles) { target.dispatchEvent(new FocusEvent(type, { bubbles: bubbles, composed: true, relatedTarget: other })); };
    HTMLElement.prototype.focus = function () {
      if (focused === this || this.disabled || !this.isConnected) return;
      var before = focused;
      if (before) before.blur();
      focused = this;
      play('focus', this, before, false);
      play('focusin', this, before, true);
    };
    HTMLElement.prototype.blur = function () {
      if (focused !== this) return;
      focused = null;
      play('blur', this, null, false);
      play('focusout', this, null, true);
    };
    try {
      Object.defineProperty(document, 'activeElement', { configurable: true, get: function () { return focused && focused.isConnected ? focused : document.body; } });
    } catch (error) { /* The browser's own value is used. */ }
  }
  if (CONFIG.hidden) {
    // A window that is not visible gets no frames, and its timers run once a second or even once a minute.
    // Messages are not slowed down, so here they drive every timer.
    var timers = new Map();
    var lastTimer = 0;
    var beating = false;
    var beat = new MessageChannel();
    beat.port1.onmessage = function () {
      var now = performance.now();
      var due = [];
      timers.forEach(function (timer, id) { if (timer.at <= now) due.push(id); });
      due.sort(function (a, b) { return timers.get(a).at - timers.get(b).at || a - b; });
      due.forEach(function (id) {
        var timer = timers.get(id);
        if (!timer) return;
        if (timer.every) timer.at = now + timer.every; else timers.delete(id);
        try { timer.run.apply(window, timer.values); } catch (error) { window.reportError(error); }
      });
      beating = timers.size > 0;
      if (beating) beat.port2.postMessage(0);
    };
    var later = function (values, repeat) {
      var ms = Math.max(repeat ? 4 : 0, Number(values[1]) || 0);
      var id = ++lastTimer;
      if (typeof values[0] !== 'function') return id;
      timers.set(id, { at: performance.now() + ms, every: repeat ? ms : 0, run: values[0], values: Array.prototype.slice.call(values, 2) });
      if (!beating) { beating = true; beat.port2.postMessage(0); }
      return id;
    };
    window.setTimeout = function () { return later(arguments, false); };
    window.setInterval = function () { return later(arguments, true); };
    window.clearTimeout = window.clearInterval = window.cancelAnimationFrame = function (id) { timers.delete(Number(id)); };
    window.requestAnimationFrame = function (callback) { return setTimeout(function () { callback(performance.now()); }, 16); };
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var original = history[name];
    history[name] = function (state, title, url) {
      effects++;
      try { return original.call(history, state, title, url); } catch (error) {
        try { original.call(history, state, title); } catch (inner) { /* The address stays the same. */ }
        if (typeof url === 'string' && url.indexOf('#') >= 0) location.hash = url.slice(url.indexOf('#'));
      }
    };
  });

  // ── Links ──
  function external(url) { effects++; send('external', { url: String(url || '').slice(0, 500) }); }
  function openPage(reference) {
    var address = reference === undefined ? CONFIG.page + (CONFIG.search || '') : String(reference);
    if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(address)) { external(address); return; }
    if (address.charAt(0) === '#') { effects++; location.hash = address; return; }
    var parts = address.split('#');
    var path = parts[0].split('?');
    var folder = CONFIG.page.indexOf('/') >= 0 && path[0].charAt(0) !== '/' ? CONFIG.page.replace(/[^/]*$/, '') : '';
    var page = [];
    (folder + path[0]).split('/').forEach(function (part) { if (part === '..') page.pop(); else if (part && part !== '.') page.push(part); });
    if (!page.length || /\/$/.test(path[0])) page.push('index.html');
    effects++;
    send('open', { page: page.join('/'), search: path[1] ? '?' + path[1] : '', hash: parts[1] || '', step: susi.next });
  }
  susi.openPage = openPage;
  // The project's own "go to page" code is pointed here, because a preview has no address of its own.
  window.__susiOpen = openPage;
  window.__susiSearch = CONFIG.search || '';
  window.__susiPath = '/' + CONFIG.page;
  window.addEventListener('click', function (event) {
    if (event.defaultPrevented || event.button) return;
    var link = event.target && event.target.closest ? event.target.closest('a[href], area[href]') : null;
    if (!link) return;
    var href = (link.getAttribute('href') || '').trim();
    if (link.hasAttribute('download') || /^(blob|data):/i.test(href)) { effects++; if (CONFIG.job) event.preventDefault(); return; }
    event.preventDefault();
    if (/^javascript:/i.test(href) || !href) return;
    if (href.charAt(0) === '#') {
      var name = href.slice(1);
      try { name = decodeURIComponent(name); } catch (error) { /* Use it as it is. */ }
      var target = name && document.getElementById(name);
      if (location.hash !== href) { effects++; location.hash = name; }
      if (target) { effects++; target.scrollIntoView({ block: 'start' }); } else if (!name || name === 'top') window.scrollTo(0, 0);
      return;
    }
    openPage(href);
  });
  window.addEventListener('submit', function (event) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    effects++;
    susi.unhandledSubmit = true;
    send('notice', { text: 'This form would send its data to a server.' });
  });

  // ── Errors ──
  function report(kind, text, file, line) {
    if (/ResizeObserver loop/.test(text)) return;
    var entry = { kind: kind, text: String(text).slice(0, 400), file: file || '', line: line || 0 };
    errors.push(entry);
    if (errors.length < 30) send('error', entry);
  }
  window.addEventListener('error', function (event) {
    if (event.target && event.target !== window && event.target.tagName) {
      report('resource', 'Could not load ' + (event.target.getAttribute('src') || event.target.getAttribute('href') || event.target.tagName.toLowerCase()));
      return;
    }
    var name = String(event.filename || '').split('/').pop() || '';
    var start = CONFIG.lines && CONFIG.lines[name];
    report('script', event.message || 'Unknown script error', name, start ? Math.max(1, event.lineno - start + 1) : 0);
  }, true);
  window.addEventListener('unhandledrejection', function (event) {
    var reason = event.reason;
    report('script', 'Unhandled promise error: ' + (reason && reason.message ? reason.message : reason));
  });
  window.addEventListener('securitypolicyviolation', function (event) {
    var blocked = String(event.blockedURI || '');
    var home = document.baseURI.replace(/[^/]*$/, '');
    if (blocked === 'eval') report('blocked', 'eval and new Function are not allowed');
    else if (blocked.indexOf(home) !== 0) report('blocked', 'The project tried to load ' + blocked + ', which does not work without the internet');
    // A missing file of the project itself is reported by the element that wanted it.
    else if (/connect/.test(event.effectiveDirective)) report('blocked', 'The project loads ' + blocked.slice(home.length) + ' with code, which does not work when index.html is opened directly');
  });
  var consoleError = console.error;
  console.error = function () {
    report('console', Array.from(arguments).map(function (part) { return part && part.message ? part.message : String(part); }).join(' '));
    return consoleError.apply(console, arguments);
  };

  // ── Which elements react to a click ──
  var clickTargets = new WeakSet();
  var anywhere = false;
  if (CONFIG.job) {
    var listen = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, handler, options) {
      if (/^(click|pointerdown|pointerup|mousedown|mouseup|touchstart|touchend|submit)$/.test(type) && handler) {
        if (this === document || this === window || this === document.body || this === document.documentElement) anywhere = true;
        else if (this && typeof this === 'object') clickTargets.add(this);
      }
      return listen.call(this, type, handler, options);
    };
    window.addEventListener('invalid', function (event) { effects++; event.preventDefault(); }, true);
  }
  susi.reacts = function (element) {
    for (var node = element; node && node !== document; node = node.parentNode) {
      if (clickTargets.has(node) || node.onclick || node.onmousedown || node.onpointerdown || node.onsubmit) return true;
      if (node.hasAttribute && (node.hasAttribute('onclick') || node.hasAttribute('popovertarget') || node.hasAttribute('commandfor'))) return true;
    }
    if (element.form && (clickTargets.has(element.form) || element.form.onsubmit) && element.type !== 'button') return true;
    if (element.type === 'reset' || element.closest('summary, label')) return true;
    return anywhere ? 'maybe' : false;
  };

  if (CONFIG.job) window.__susiTest = susi;
  window.addEventListener('load', function () {
    if (CONFIG.hash) { var target = document.getElementById(CONFIG.hash); if (target) target.scrollIntoView(); }
    send('ready', { title: document.title });
  });
})();
`;

export const TESTER_RUNTIME = String.raw`
(function () {
  'use strict';
  var susi = window.__susiTest;
  if (!susi) return;
  try { delete window.__susiTest; } catch (error) { /* It stays, which does no harm. */ }
  var job = susi.config.job;
  var WAIT = 2500;
  var timeout = window.setTimeout;
  var pause = function (ms) { return new Promise(function (resolve) { timeout.call(window, resolve, ms); }); };
  var tidy = function (text) { return String(text === null || text === undefined ? '' : text).replace(/\s+/g, ' ').trim(); };
  var short = function (text, length) { text = tidy(text); return text.length > (length || 80) ? text.slice(0, length || 80) + '...' : text; };

  function visible(element) {
    if (!element || !element.isConnected) return false;
    var box = element.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) return false;
    // Fade-in effects stand still while the window is not visible.
    var fades = !susi.config.hidden;
    if (element.checkVisibility) return element.checkVisibility({ opacityProperty: fades, visibilityProperty: true, checkOpacity: fades, checkVisibilityCSS: true });
    var style = getComputedStyle(element);
    return style.visibility !== 'hidden' && style.display !== 'none' && (!fades || Number(style.opacity) > 0);
  }

  // Understands :contains("...") and :has-text("..."), which are not CSS but are often written.
  function all(selector) {
    var words = [];
    var css = String(selector).replace(/:(?:contains|has-text)\(\s*(["']?)(.*?)\1\s*\)/g, function (whole, quote, text) { words.push(text.toLowerCase()); return ''; }) || '*';
    var found;
    try { found = Array.from(document.querySelectorAll(css)); } catch (error) { throw new Error('The test uses "' + short(selector) + '", which is not a valid selector.'); }
    if (!words.length) return found;
    return found.filter(function (element) { var text = tidy(element.textContent).toLowerCase(); return words.every(function (word) { return text.indexOf(word) >= 0; }); })
      .filter(function (element, index, list) { return !list.some(function (other) { return other !== element && element.contains(other); }); });
  }
  function first(selector) { var list = all(selector); return list.find(visible) || list[0] || null; }

  async function until(check, ms) {
    var end = Date.now() + (ms === undefined ? WAIT : ms);
    var value = check();
    while (!value && Date.now() < end) { await pause(60); value = check(); }
    return value;
  }

  function nameOf(element) {
    var text = tidy(element.getAttribute('aria-label') || element.innerText || element.value || element.title || element.getAttribute('placeholder') || '');
    return text ? '"' + short(text, 40) + '"' : element.id ? '#' + element.id : '<' + element.tagName.toLowerCase() + '>';
  }
  function pathOf(element) {
    if (element.id && document.querySelectorAll('#' + CSS.escape(element.id)).length === 1) return '#' + CSS.escape(element.id);
    var parts = [];
    for (var node = element; node && node !== document.documentElement; node = node.parentElement) {
      var index = Array.from(node.parentElement ? node.parentElement.children : [node]).indexOf(node) + 1;
      parts.unshift(node.tagName.toLowerCase() + ':nth-child(' + index + ')');
    }
    return 'html > ' + parts.join(' > ');
  }

  // ── The visible pointer ──
  var pointer = document.createElement('div');
  pointer.setAttribute('aria-hidden', 'true');
  pointer.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(245,158,11,.35);border:3px solid #d97706;box-sizing:border-box;z-index:2147483647;pointer-events:none;transition:transform .22s ease-out,background .12s;transform:translate(40px,40px)';
  document.documentElement.appendChild(pointer);
  async function pointAt(element) {
    element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    await pause(40);
    var box = element.getBoundingClientRect();
    pointer.style.transform = 'translate(' + Math.round(box.left + box.width / 2) + 'px,' + Math.round(box.top + Math.min(box.height / 2, 200)) + 'px)';
    await pause(230);
  }
  async function press(element) {
    pointer.style.background = 'rgba(217,119,6,.85)';
    var box = element.getBoundingClientRect();
    var at = { bubbles: true, cancelable: true, composed: true, view: window, clientX: box.left + box.width / 2, clientY: box.top + box.height / 2, button: 0 };
    element.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ pointerId: 1, isPrimary: true }, at)));
    var go = element.dispatchEvent(new MouseEvent('mousedown', at));
    if (go && element.focus) element.focus({ preventScroll: true });
    element.dispatchEvent(new PointerEvent('pointerup', Object.assign({ pointerId: 1, isPrimary: true }, at)));
    element.dispatchEvent(new MouseEvent('mouseup', at));
    element.click();
    await pause(120);
    pointer.style.background = 'rgba(245,158,11,.35)';
  }
  function coveredBy(element) {
    var box = element.getBoundingClientRect();
    var x = box.left + box.width / 2, y = box.top + box.height / 2;
    if (x < 0 || y < 0 || x > innerWidth || y > innerHeight) return null;
    var top = document.elementFromPoint(x, y);
    if (!top || top === element || element.contains(top) || top.contains(element)) return null;
    var label = top.closest('label');
    if (label && label.control === element) return null;
    return top;
  }

  // ── Steps ──
  function setValue(element, value) {
    var proto = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(element, value);
  }
  function fire(element, type) { element.dispatchEvent(new Event(type, { bubbles: true })); }
  async function need(target, looseVisibility) {
    if (!target) throw new Error('The test has a step without a target.');
    var element = await until(function () { var item = first(target); return item && (looseVisibility || visible(item)) ? item : null; });
    if (element) return element;
    throw new Error(first(target) ? short(target) + ' exists but cannot be seen.' : short(target) + ' was not found on the page.');
  }
  /** The step makes no sense on this page. That says nothing about the project. */
  function wrongTest(text) { var error = new Error(text); error.wrongTest = true; return error; }
  function keyEvent(type, key) { return new KeyboardEvent(type, { key: key, code: key.length === 1 ? 'Key' + key.toUpperCase() : key, bubbles: true, cancelable: true }); }

  var actions = {
    click: async function (step) {
      var element = await need(step.target);
      await pointAt(element);
      if (element.disabled) throw new Error(nameOf(element) + ' is disabled and cannot be clicked.');
      var cover = coveredBy(element);
      if (cover) throw new Error(nameOf(element) + ' is covered by <' + cover.tagName.toLowerCase() + (cover.id ? ' id="' + cover.id + '"' : '') + '> and cannot be clicked.');
      await press(element);
    },
    type: async function (step) {
      var element = await need(step.target);
      await pointAt(element);
      element.focus({ preventScroll: true });
      if (element.isContentEditable) { element.textContent = step.value || ''; fire(element, 'input'); return; }
      if (element instanceof HTMLSelectElement) return actions.select(step);
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) throw wrongTest(short(step.target) + ' is not a field.');
      setValue(element, step.value || '');
      if (step.value && !element.value) throw new Error('The field ' + nameOf(element) + ' (type ' + element.type + ') does not accept "' + short(step.value, 40) + '".');
      element.dispatchEvent(keyEvent('keydown', (step.value || ' ').slice(-1)));
      element.dispatchEvent(new InputEvent('input', { bubbles: true, data: step.value || '', inputType: 'insertText' }));
      element.dispatchEvent(keyEvent('keyup', (step.value || ' ').slice(-1)));
      fire(element, 'change');
    },
    select: async function (step) {
      var element = await need(step.target);
      await pointAt(element);
      if (!(element instanceof HTMLSelectElement)) return press(element);
      var wanted = tidy(step.value).toLowerCase();
      var options = Array.from(element.options);
      var option = options.find(function (item) { return item.value.toLowerCase() === wanted || tidy(item.text).toLowerCase() === wanted; })
        || options.find(function (item) { return tidy(item.text).toLowerCase().indexOf(wanted) >= 0; });
      if (!option) throw new Error('The list ' + nameOf(element) + ' has no option "' + short(step.value, 40) + '".');
      option.selected = true;
      fire(element, 'input'); fire(element, 'change');
    },
    check: async function (step) {
      var element = await need(step.target, true);
      if (element.type !== 'checkbox' && element.type !== 'radio') { await pointAt(element); return press(element); }
      var shown = visible(element) ? element : (element.labels && element.labels[0]) || element;
      await pointAt(shown);
      if (!element.checked) await press(shown);
      if (!element.checked) throw new Error(short(step.target) + ' could not be ticked.');
    },
    press: async function (step) {
      var element = step.target ? await need(step.target) : document.activeElement || document.body;
      var key = step.value || 'Enter';
      if (step.target) { await pointAt(element); element.focus({ preventScroll: true }); }
      var go = element.dispatchEvent(keyEvent('keydown', key));
      if (go && key.length === 1) element.dispatchEvent(keyEvent('keypress', key));
      if (go && key === 'Enter' && element instanceof HTMLInputElement && element.form) element.form.requestSubmit();
      else if (go && (key === 'Enter' || key === ' ') && element.matches('button, a[href], summary')) element.click();
      else if (go && key === 'Escape') { var dialog = document.querySelector('dialog[open]'); if (dialog) { fire(dialog, 'cancel'); dialog.close(); } }
      element.dispatchEvent(keyEvent('keyup', key));
    },
    wait: function (step) { return pause(Math.min(2000, Number(step.value) || 300)); },
    open: async function (step) { susi.openPage(step.value || 'index.html'); await pause(5000); throw new Error('The page ' + short(step.value) + ' did not open.'); }
  };

  var plain = function (text) { return tidy(text).toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, ''); };
  var loose = function (text) { return plain(text).replace(/[\s,]/g, ''); };
  function has(text, wanted) { return plain(text).indexOf(plain(wanted)) >= 0 || (loose(wanted) !== '' && loose(text).indexOf(loose(wanted)) >= 0); }
  function textOf(element) { return 'value' in element && /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) ? element.value : element.innerText === undefined ? element.textContent : element.innerText; }

  var expectations = {
    visible: async function (step) { if (!await until(function () { return all(step.target).some(visible); })) throw new Error(short(step.target) + (first(step.target) ? ' exists but cannot be seen.' : ' was not found on the page.')); },
    hidden: async function (step) { if (!await until(function () { return !all(step.target).some(visible); })) throw new Error(short(step.target) + ' should be hidden, but it can still be seen.'); },
    text: async function (step) {
      var target = step.target || 'body';
      if (await until(function () { return all(target).some(function (item) { return has(textOf(item), step.value || ''); }); })) return;
      var item = first(target);
      throw new Error(item ? 'Expected ' + short(target) + ' to show "' + short(step.value) + '", but it shows "' + short(textOf(item), 140) + '".' : short(target) + ' was not found on the page.');
    },
    value: async function (step) {
      if (await until(function () { return all(step.target).some(function (item) { return has(item.value, step.value || ''); }); })) return;
      var item = first(step.target);
      throw new Error(item ? 'Expected ' + short(step.target) + ' to hold "' + short(step.value) + '", but it holds "' + short(item.value) + '".' : short(step.target) + ' was not found on the page.');
    },
    count: async function (step) {
      var wanted = Number(step.value) || 1;
      var seen = function () { return all(step.target).filter(visible).length; };
      if (!await until(function () { return seen() >= wanted; })) throw new Error('Expected at least ' + wanted + ' of ' + short(step.target) + ', but there are ' + seen() + '.');
    }
  };

  function describe(step) {
    if (step.expect) return 'expect ' + step.expect + ' ' + (step.target || '') + (step.value ? ' "' + short(step.value, 50) + '"' : '');
    return step.do + ' ' + (step.target || '') + (step.value ? ' "' + short(step.value, 50) + '"' : '');
  }

  /** The element of the last step that worked. */
  var used = null;

  async function runSteps() {
    for (var index = job.from || 0; index < job.steps.length; index++) {
      var step = job.steps[index];
      // Where to go on when this step opens another page.
      susi.next = step.expect ? index : index + 1;
      susi.send('step', { index: index, text: describe(step) });
      try {
        await (step.expect ? expectations[step.expect](step) : actions[step.do](step));
        if (step.target) used = first(step.target) || used;
      } catch (error) {
        return { ok: false, wrongTest: error.wrongTest === true, step: index, detail: 'Step ' + (index + 1) + ' (' + describe(step) + '): ' + error.message };
      }
      await pause(60);
    }
    return { ok: true };
  }

  // ── What a careful visitor notices ──
  function rgb(text) { var parts = (text.match(/[\d.]+/g) || []).map(Number); return /^rgba?\(/.test(text) && parts.length >= 3 ? { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 } : null; }
  function light(color) { return [color.r, color.g, color.b].reduce(function (sum, value, index) { var part = value / 255; part = part <= 0.03928 ? part / 12.92 : Math.pow((part + 0.055) / 1.055, 2.4); return sum + part * [0.2126, 0.7152, 0.0722][index]; }, 0); }
  function contrastOf(element) {
    var style = getComputedStyle(element);
    var ink = rgb(style.color);
    if (!ink || ink.a < 0.9 || style.webkitTextFillColor !== style.color) return null;
    for (var node = element; node; node = node.parentElement) {
      var own = getComputedStyle(node);
      if (own.backgroundImage !== 'none' || Number(own.opacity) < 0.9 || own.mixBlendMode !== 'normal') return null;
      if (node !== element && own.position === 'absolute') return null;
      var paper = rgb(own.backgroundColor);
      if (paper && paper.a > 0.95) { var a = light(ink), b = light(paper); return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }
      if (paper && paper.a > 0) return null;
    }
    var white = 1; var dark = light(ink);
    return (white + 0.05) / (dark + 0.05);
  }

  function look() {
    var body = document.body;
    var facts = { empty: tidy(body.innerText).length < 15 && !document.querySelector('canvas, svg, img'), fields: [], links: [], images: [], contrast: [], buttons: [] };
    document.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea').forEach(function (field) {
      if (!visible(field)) return;
      if (!(field.labels && field.labels.length) && !field.getAttribute('aria-label') && !field.getAttribute('aria-labelledby') && !field.title) facts.fields.push(nameOf(field));
    });
    document.querySelectorAll('a').forEach(function (link) {
      if (!visible(link)) return;
      var href = link.getAttribute('href');
      var goes = href !== null && href.trim() !== '' && href.trim() !== '#' && !/^javascript:/i.test(href);
      if (goes && href.charAt(0) === '#') {
        var id = href.slice(1);
        try { id = decodeURIComponent(id); } catch (error) { /* Use it as it is. */ }
        if (id !== 'top' && !document.getElementById(id) && !document.getElementsByName(id).length && susi.reacts(link) === false) facts.links.push(nameOf(link) + ' points to ' + short(href, 40) + ', which is not on the page.');
      } else if (!goes && susi.reacts(link) === false) facts.links.push(nameOf(link) + ' leads nowhere.');
    });
    document.querySelectorAll('img').forEach(function (image) { if (visible(image) && image.complete && !image.naturalWidth) facts.images.push(short(image.getAttribute('src'), 60)); });
    var texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    var checked = new Set();
    while (texts.nextNode() && checked.size < 400) {
      var element = texts.currentNode.parentElement;
      if (!element || checked.has(element) || !tidy(texts.currentNode.nodeValue) || /^(SCRIPT|STYLE|NOSCRIPT|OPTION)$/.test(element.tagName) || !visible(element) || element.closest('[disabled], [aria-disabled=true], svg')) continue;
      checked.add(element);
      var ratio = contrastOf(element);
      var style = getComputedStyle(element);
      var size = parseFloat(style.fontSize);
      var large = size >= 24 || (size >= 18.6 && Number(style.fontWeight) >= 700);
      if (ratio !== null && ratio < (large ? 3 : 4.5)) facts.contrast.push({ text: nameOf(element), ratio: Math.round(ratio * 10) / 10, large: large });
    }
    document.querySelectorAll('button, [role=button], input[type=submit], input[type=button]').forEach(function (button) {
      if (!visible(button) || button.disabled || button.getAttribute('aria-disabled') === 'true' || button.closest('a[href]')) return;
      facts.buttons.push({ path: pathOf(button), name: nameOf(button), reacts: susi.reacts(button) });
    });
    return facts;
  }

  async function tryButton() {
    var button = await until(function () { return document.querySelector(job.path); }, 1500);
    if (!button || !visible(button)) return { skipped: true };
    await pointAt(button);
    if (coveredBy(button)) return { covered: true, name: nameOf(button) };
    var before = susi.effects();
    var changes = 0;
    var watcher = new MutationObserver(function (list) { changes += list.length; });
    watcher.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    var values = function () { return Array.from(document.querySelectorAll('input, select, textarea')).map(function (field) { return field.type === 'checkbox' || field.type === 'radio' ? field.checked : field.value; }).join('|'); };
    var fields = values();
    var scroll = scrollX + ',' + scrollY + location.hash + document.documentElement.className + document.documentElement.getAttribute('data-theme') + document.documentElement.style.cssText;
    await press(button);
    await until(function () { return changes || susi.effects() > before; }, 700);
    watcher.disconnect();
    var moved = document.activeElement !== button && document.activeElement !== document.body;
    var after = scrollX + ',' + scrollY + location.hash + document.documentElement.className + document.documentElement.getAttribute('data-theme') + document.documentElement.style.cssText;
    return { worked: Boolean(changes || susi.effects() > before || moved || fields !== values() || scroll !== after), reacts: susi.reacts(button), name: nameOf(button) };
  }

  // ── What is on the screen at the end ──
  function screen(limit) {
    var lines = [''];
    var at = 0;
    var add = function (text) { lines[lines.length - 1] += (lines[lines.length - 1] && !/\s$/.test(lines[lines.length - 1]) ? ' ' : '') + text; };
    var line = function () { if (lines[lines.length - 1]) lines.push(''); };
    (function read(node) {
      if (node.nodeType === 3) { var text = tidy(node.nodeValue); if (text && node.parentElement && visible(node.parentElement)) add(text); return; }
      if (node.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|OPTION)$/.test(node.tagName)) return;
      var style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return;
      var block = !/^(inline|contents)/.test(style.display);
      if (block) line();
      if (node === used) at = lines.length - 1;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(node.tagName)) {
        if (!visible(node)) return;
        var label = (node.labels && node.labels[0] ? node.labels[0].innerText : '') || node.getAttribute('aria-label') || node.placeholder || node.id;
        if (node.type === 'checkbox' || node.type === 'radio') add(node.checked ? '(x)' : '( )');
        else add('field ' + short(label, 40) + ': "' + short(node.tagName === 'SELECT' && node.selectedOptions[0] ? node.selectedOptions[0].text : node.value, 60) + '"');
      } else if (node.tagName === 'BUTTON' || node.getAttribute('role') === 'button') {
        if (visible(node)) add('[' + (short(node.innerText, 40) || short(node.getAttribute('aria-label'), 40)) + ']' + (node.disabled ? ' (off)' : ''));
      } else if (node.tagName === 'IMG') {
        if (visible(node)) add('(picture: ' + short(node.alt, 40) + ')');
      } else {
        if (/^H[1-3]$/.test(node.tagName)) add('#');
        node.childNodes.forEach(read);
      }
      if (block) line();
    })(document.body);
    if (!lines[lines.length - 1]) lines.pop();
    if (lines.join('\n').length <= limit) return lines.join('\n');
    // Only a part of a long page is sent, and the place that was used last is always in it.
    var from = Math.min(at, lines.length - 1);
    var to = from;
    var left = limit - lines[from].length;
    for (var grew = true; grew;) {
      grew = false;
      if (to < lines.length - 1 && lines[to + 1].length < left) { to++; left -= lines[to].length + 1; grew = true; }
      if (from > 0 && lines[from - 1].length < left) { from--; left -= lines[from].length + 1; grew = true; }
    }
    return (from ? '(...)\n' : '') + lines.slice(from, to + 1).join('\n').slice(0, limit) + (to < lines.length - 1 ? '\n(...)' : '');
  }
  // CSS such as "display: flex" silently wins over the hidden attribute.
  function stuck() {
    return Array.from(document.querySelectorAll('[hidden]:not([hidden="until-found"])')).filter(visible)
      .filter(function (element, index, list) { return !list.some(function (other) { return other !== element && other.contains(element); }); })
      .slice(0, 5).map(function (element) { return '<' + element.tagName.toLowerCase() + (element.id ? ' id="' + element.id + '"' : '') + '> (' + nameOf(element) + ')'; });
  }

  function fits() {
    var width = document.documentElement.clientWidth;
    var over = document.documentElement.scrollWidth - width;
    if (over <= 2) return { over: 0, wide: [] };
    var wide = Array.from(document.body.querySelectorAll('*')).filter(function (element) {
      var box = element.getBoundingClientRect();
      if (box.right <= width + 2 || box.width < 1) return false;
      for (var node = element.parentElement; node && node !== document.body; node = node.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(node).overflowX)) return false;
      return true;
    }).filter(function (element, index, list) { return !list.some(function (other) { return other !== element && element.contains(other); }); })
      .slice(0, 4).map(function (element) { return '<' + element.tagName.toLowerCase() + (element.id ? ' id="' + element.id + '"' : element.className && typeof element.className === 'string' ? ' class="' + short(element.className, 40) + '"' : '') + '>'; });
    return { over: over, wide: wide };
  }

  window.addEventListener('load', function () {
    setTimeout(async function () {
      var result;
      try {
        result = job.kind === 'steps' ? await runSteps() : job.kind === 'button' ? await tryButton() : job.kind === 'width' ? fits() : look();
      } catch (error) {
        result = { ok: false, detail: error && error.message ? error.message : String(error) };
      }
      susi.send('result', { result: result, screen: screen(job.kind === 'look' ? 6000 : 2400), stuck: stuck() });
    }, job.kind === 'look' ? 500 : 250);
  });
})();
`;
