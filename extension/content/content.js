/*
 * SocraticAI content script.
 *  1. Watches the AI chat composer on supported sites.
 *  2. When a Biology "just give me the answer" prompt is submitted, blocks the
 *     submission and opens the locked Socratic overlay.
 *  3. The overlay stays until the exit quiz is passed (or a researcher PIN unlocks it).
 */
(() => {
  'use strict';
  if (window.__socraticAI) return;
  window.__socraticAI = true;

  const Detector = globalThis.SocraticDetector;

  // ---------------------------------------------------------------- sites
  const SITES = {
    gemini: {
      match: h => h === 'gemini.google.com',
      name: 'Gemini',
      composer: ['rich-textarea .ql-editor[contenteditable="true"]', 'div.ql-editor[contenteditable="true"]', '[role="textbox"][contenteditable="true"]', 'textarea'],
      send: ['button.send-button', 'button[aria-label*="Send" i]', 'button[data-test-id*="send" i]'],
    },
    chatgpt: {
      match: h => h === 'chatgpt.com' || h === 'chat.openai.com',
      name: 'ChatGPT',
      composer: ['#prompt-textarea', 'div.ProseMirror[contenteditable="true"]', 'textarea'],
      send: ['button[data-testid="send-button"]', '#composer-submit-button', 'button[aria-label*="Send" i]'],
    },
    claude: {
      match: h => h === 'claude.ai',
      name: 'Claude',
      composer: ['div.ProseMirror[contenteditable="true"]', '[contenteditable="true"][role="textbox"]', 'textarea'],
      send: ['button[aria-label*="Send" i]', 'button[type="submit"]'],
    },
    // Local test page used by the automated tests (see tests/fixtures/mock-chat.html).
    mock: {
      match: h => h === 'localhost' || h === '127.0.0.1',
      name: 'Mock Chat',
      composer: ['#composer'],
      send: ['#send'],
    },
  };
  const siteKey = Object.keys(SITES).find(k => SITES[k].match(location.hostname));
  if (!siteKey) return;
  const site = SITES[siteKey];

  // ---------------------------------------------------------------- messaging
  function send(type, payload) {
    return new Promise((resolve, reject) => {
      try {
        chrome.runtime.sendMessage({ type, payload }, res => {
          if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
          if (!res) return reject(new Error('No response from SocraticAI'));
          res.ok ? resolve(res.data) : reject(new Error(res.error));
        });
      } catch (e) { reject(e); }
    });
  }

  let config = null;
  async function loadConfig() {
    try { config = await send('getConfig'); } catch { config = null; }
  }

  // ---------------------------------------------------------------- composer helpers
  const isVisible = el => !!el && el.getClientRects().length > 0;

  function findComposer(from) {
    if (from) {
      for (const sel of site.composer) {
        const hit = from.closest?.(sel);
        if (hit) return hit;
      }
    }
    for (const sel of site.composer) {
      const els = Array.from(document.querySelectorAll(sel)).filter(isVisible);
      if (els.length) return els[els.length - 1];
    }
    return null;
  }

  const composerText = el => (!el ? '' : 'value' in el && el.tagName === 'TEXTAREA' ? el.value : el.innerText || el.textContent || '');

  const isSendButton = el => site.send.some(sel => el.closest?.(sel));

  // ---------------------------------------------------------------- interception
  // Attachments (images/files) waiting to be sent with the prompt. The question is often inside
  // them, so the detector can't judge the subject from the text alone.
  const ATTACHMENT_SEL = [
    'uploader-file-preview', 'uploader-file-preview-container', '[class*="file-preview" i]',
    '[class*="attachment" i]', '[data-testid*="attachment" i]', '[data-testid*="file-thumbnail" i]',
    '[data-test-id*="file" i]', 'img[src^="blob:"]', 'img[src^="data:image"]',
  ].join(',');
  // Files added on this page (file picker, drag-and-drop or paste) since the last prompt went
  // through. The images are sent to the AI check and the tutor; the flag works even when the
  // site's preview markup is unknown. Cleared when a prompt is sent normally.
  let fileAddedAt = 0;
  let pendingFiles = [];
  let grace = null; // { text, until }: the prompt put back in the box when the overlay unlocked
  function markFile(list) {
    const files = [...(list || [])].filter(Boolean);
    if (!files.length) return;
    fileAddedAt = Date.now();
    // Up to 25 MB: full-screen PNG screenshots are often 5–10 MB; they are shrunk before upload.
    for (const f of files) {
      const dup = pendingFiles.some(p => p.size === f.size && p.type === f.type);
      if (/^image\//.test(f.type) && f.size < 25e6 && pendingFiles.length < 3 && !dup) pendingFiles.push(f);
    }
    readImages(); // start shrinking now so the check doesn't wait for it later
  }
  // Clipboard images can arrive in .files, .items or both (screenshot tools, "Copy image").
  const clipboardFiles = cd => [...(cd?.files || []), ...[...(cd?.items || [])].filter(i => i.kind === 'file').map(i => i.getAsFile())];
  function clearFiles() { fileAddedAt = 0; pendingFiles = []; }
  document.addEventListener('change', e => { if (e.target instanceof HTMLInputElement && e.target.type === 'file') markFile(e.target.files); }, true);
  document.addEventListener('drop', e => markFile(e.dataTransfer?.files), true);
  document.addEventListener('paste', e => markFile(clipboardFiles(e.clipboardData)), true);
  // Files chosen through the site's own (detached) upload input, reported by page-hook.js.
  window.addEventListener('message', e => {
    if (e.source !== window || e.data?.__socraticAI !== 'files') return;
    markFile(e.data.files);
    setTimeout(() => onComposerChange(null), 50); // start the AI check early
  });
  const recentFile = () => fileAddedAt && Date.now() - fileAddedAt < 30 * 60 * 1000;
  // Images are shrunk to at most 1024 px JPEG before upload (phone screenshots are often several MB)
  // and memoised per file, so an early check and the send share the same work.
  const imageCache = new WeakMap();
  async function encodeImage(file) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
      const g = canvas.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, canvas.width, canvas.height);
      g.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
      return { mimeType: 'image/jpeg', data: await blobToBase64(blob) };
    } catch {
      return { mimeType: file.type, data: await blobToBase64(file) }; // unsupported format: send as-is
    }
  }
  const blobToBase64 = blob => new Promise(res => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1] || '');
    r.onerror = () => res('');
    r.readAsDataURL(blob);
  });
  const readImages = () => Promise.all(pendingFiles.map(f => {
    if (!imageCache.has(f)) imageCache.set(f, encodeImage(f));
    return imageCache.get(f);
  })).then(list => list.filter(i => i && i.data));

  function hasAttachment(composer) {
    if (recentFile()) return true;
    if (!composer) return false;
    // Input area: Gemini fieldset.input-area-fieldset (previews can sit in its .input-area parent);
    // ChatGPT/Claude: form or fieldset. Prefer these over inner divs also named "*input-area*".
    let area = composer.closest('fieldset, form') || composer.closest('[class*="input-area" i], [class*="composer" i]');
    if (area?.parentElement && /input-area|composer/i.test(String(area.parentElement.className) + area.parentElement.tagName)) area = area.parentElement;
    if (!area) { area = composer; for (let i = 0; i < 6 && area.parentElement; i++) area = area.parentElement; }
    const visible = el => !composer.contains(el) && el.getClientRects().length > 0;
    if ([...area.querySelectorAll(ATTACHMENT_SEL)].some(visible)) return true;
    // Fallback: any real image thumbnail in the input area (UI icons are SVG/font glyphs, not <img>).
    return [...area.querySelectorAll('img')].some(img => visible(img) && img.getBoundingClientRect().width >= 32);
  }

  const log = msg => console.info('[SocraticAI] ' + msg);
  // Decision summary (no prompt text) for the "Recent checks" list in settings.
  function record(decision, by, r, extra = {}) {
    send('logCheck', {
      decision, by, site: siteKey,
      intent: r ? `${r.intentScore}/${r.threshold}` : '', rules: r ? r.matchedRules.join(', ') : '',
      biology: r ? r.isBiology : null, attachment: r ? r.hasAttachment : null, ...extra,
    }).catch(() => {});
  }
  const describe = r => `intent ${r.intentScore}/${r.threshold} [${r.matchedRules.join(', ')}] · biology: ${r.isBiology ? 'yes' : 'no'} · attachment: ${r.hasAttachment ? 'yes' : 'no'}`;

  // On-device check. Returns null when SocraticAI shouldn't look at this send at all.
  function analyzeLocal(text, composer) {
    if (!config) { log('not checked: settings not loaded'); return null; }
    if (!config.enabled) { log('not checked: paused'); return null; }
    if (siteKey !== 'mock' && config.sites && config.sites[siteKey] === false) { log('not checked: site turned off'); return null; }
    // Just unlocked: the exact prompt put back in the box may be sent once.
    const norm = t => String(t).replace(/\s+/g, ' ').trim().toLowerCase();
    // It only applies to the very next send; anything else uses it up.
    const g = grace;
    grace = null;
    if (g && g.until > Date.now() && norm(text) === norm(g.text)) {
      clearFiles();
      log('allowed · the prompt returned after unlocking');
      return null;
    }
    return Detector.analyze(text, {
      biologyOnly: config.biologyOnly, sensitivity: config.sensitivity, hasAttachment: hasAttachment(composer),
    });
  }

  // intercept: clear-cut shortcut request · allow: nothing answer-seeking · ask: let Gemini decide
  function decide(r, text) {
    if (!config.aiCheck) return r.intercept ? 'intercept' : 'allow';
    if (r.intercept && r.isBiology && r.intentScore >= r.threshold + 2) return 'intercept';
    if (r.isBiology || r.hasAttachment || r.intentScore >= r.threshold) return 'ask';
    // No Biology word, no attachment, weak or no answer-seeking signal: only a long pasted
    // question (which may use Biology terms the word list doesn't know) is worth checking.
    if (r.intentScore >= 2 && text.length > 80) return 'ask';
    return 'allow';
  }

  function block(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  let checking = false;
  let sendPressedAt = 0;
  let bypass = false; // our own re-send of a prompt the AI check allowed

  function tryIntercept(e, composer) {
    if (bypass) { bypass = false; return; }
    if (checking) { block(e); return; }
    const text = composerText(composer).trim();
    if (!text) return;
    const r = analyzeLocal(text, composer);
    if (!r) return;
    const band = decide(r, text);

    if (band === 'allow') { log('allowed · ' + describe(r)); record('allowed', 'rules', r); clearFiles(); return; }
    if (!config.configured) {
      // Caught, but no Gemini key and demo mode is off: let the prompt through and say why.
      log('allowed (not set up) · ' + describe(r));
      record('allowed', 'not set up', r);
      if (r.intercept) showNotice('SocraticAI caught this prompt but isn’t set up yet. Add a Gemini API key or turn on demo mode in its settings.');
      clearFiles();
      return;
    }
    block(e);
    sendPressedAt = Date.now();
    if (band === 'intercept') {
      log('intercepted · ' + describe(r));
      record('intercepted', 'rules', r);
      readImages().then(images => launch(text, r, images));
      return;
    }
    aiCheck(text, r, composer);
  }

  // AI-check results by prompt text + attached files. Checks start while the student is still
  // typing (after a short pause), so the verdict is usually ready when they press Enter.
  const checks = new Map();
  let lastCheckError = ''; // why the last AI check gave no verdict (shown in the log and Recent checks)
  const checkKey = text => String(text).replace(/\s+/g, ' ').trim().toLowerCase() + '|' + pendingFiles.map(f => f.name + f.size).join(',');
  function startCheck(text) {
    const key = checkKey(text);
    if (!checks.has(key)) {
      const promise = readImages()
        .then(images => { lastCheckError = ''; return send('classify', { text, images }); })
        .catch(err => { checks.delete(key); lastCheckError = err.message; log('AI check failed (' + err.message + '), using on-device rules'); return null; });
      checks.set(key, promise);
      if (checks.size > 20) checks.delete(checks.keys().next().value);
    }
    return checks.get(key);
  }

  let typingTimer = 0;
  function onComposerChange(e) {
    if (overlay.open || !config?.aiCheck || !config.configured || !config.enabled) return;
    const composer = findComposer(e?.target instanceof Element ? e.target : null);
    if (!composer) return;
    clearTimeout(typingTimer);
    typingTimer = setTimeout(() => {
      const text = composerText(composer).trim();
      if (text.length < 4) return;
      const r = Detector.analyze(text, { biologyOnly: config.biologyOnly, sensitivity: config.sensitivity, hasAttachment: hasAttachment(composer) });
      if (decide(r, text) === 'ask') startCheck(text);
    }, 700);
  }
  document.addEventListener('input', onComposerChange, true);
  document.addEventListener('paste', e => { if (clipboardFiles(e.clipboardData).length) setTimeout(() => onComposerChange(e), 50); }, true);

  async function aiCheck(text, r, composer) {
    checking = true;
    const pending = startCheck(text);
    // Only show the pill if the answer isn't already there.
    const pill = setTimeout(() => showNotice('SocraticAI is checking…', { sticky: true, quiet: true }), 150);
    // With an image the check is slower but matters most (the question is in the image), so it may
    // take longer before falling back to the word rules, which can't see images.
    const limit = pendingFiles.length ? 9000 : 3500;
    const verdict = await Promise.race([pending, new Promise(res => setTimeout(() => res(null), limit))]);
    clearTimeout(pill);
    const waited = Date.now() - sendPressedAt;
    const images = await readImages(); // already encoded for the check (memoised)
    hideNotice();
    checking = false;
    // No verdict and an image attached: the word rules can't see the question in the image, so catch
    // it unless the student clearly asks to learn.
    const wantsToLearn = /\b(explain|why|how (does|do|is|are)|help me understand|teach me|learn)\b/i.test(text);
    const noVerdict = lastCheckError || `still waiting at the ${limit / 1000} s limit`;
    const intercept = verdict ? verdict.intercept : (r.intercept || (r.hasAttachment && !wantsToLearn));
    log(`${intercept ? 'intercepted' : 'allowed'} · ${verdict ? `AI check (${verdict.ms} ms, waited ${waited} ms after send): biology ${verdict.biology ? 'yes' : 'no'}, wants answer ${verdict.seeksAnswer ? 'yes' : 'no'} · ${verdict.reason}${verdict.trace ? ' · ' + verdict.trace : ''}` : `on-device rules (no AI verdict after ${waited} ms: ${noVerdict})`} · ${describe(r)}`);
    record(intercept ? 'intercepted' : 'allowed', verdict ? 'AI check' : 'rules (AI check unavailable)', r,
      verdict ? { reason: verdict.reason, aiMs: verdict.ms, waitedMs: waited, images: images.length } : { reason: noVerdict, waitedMs: waited, images: images.length });
    if (intercept) {
      const detection = { ...r, topics: verdict?.topic ? [verdict.topic] : r.topics, llm: verdict };
      launch(text, detection, images);
    } else {
      clearFiles();
      resend(composer);
    }
  }

  // Send the prompt the way the student would have: click the site's send button, else press Enter.
  function resend(composer) {
    bypass = true;
    setTimeout(() => { bypass = false; }, 1500);
    // Never a "Stop response" button (shown while the site is still answering).
    const isSend = b => isVisible(b) && !/stop/i.test((b.getAttribute('aria-label') || '') + ' ' + b.className);
    const btn = site.send.map(sel => [...document.querySelectorAll(sel)].filter(isSend).pop()).find(Boolean);
    if (btn && !btn.disabled) { btn.click(); return; }
    composer.focus();
    composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  }

  // Capture phase on window runs before the site's own handlers.
  window.addEventListener('keydown', e => {
    if (overlay.open) {
      // While locked, the page receives no keystrokes.
      if (!e.composedPath().includes(overlay.host)) block(e);
      return;
    }
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.altKey) return;
    const composer = findComposer(e.target);
    if (composer && (composer === e.target || composer.contains(e.target))) tryIntercept(e, composer);
  }, true);

  for (const type of ['pointerdown', 'mousedown', 'click']) {
    window.addEventListener(type, e => {
      if (overlay.open) {
        if (!e.composedPath().includes(overlay.host)) block(e);
        return;
      }
      if (type !== 'click' || !(e.target instanceof Element) || !isSendButton(e.target)) return;
      tryIntercept(e, findComposer());
    }, true);
  }

  window.addEventListener('submit', e => {
    if (overlay.open) return block(e);
    const composer = findComposer(e.target.querySelector?.(site.composer.join(',')));
    if (composer && e.target.contains(composer)) tryIntercept(e, composer);
  }, true);

  // Small non-blocking notice (setup problems only — students never see it once configured).
  function showNotice(message, opts = {}) {
    let host = document.querySelector('socratic-ai-notice');
    if (!host) {
      host = document.createElement('socratic-ai-notice');
      const sh = host.attachShadow({ mode: 'open' });
      sh.innerHTML = `<style>
        :host { all: initial; position: fixed; z-index: 2147483647; left: 50%; bottom: 28px; transform: translateX(-50%); }
        div { max-width: 460px; padding: 12px 16px; border-radius: 14px; background: #0a0a0a; color: #fff;
          font: 500 13.5px/1.45 -apple-system, BlinkMacSystemFont, Inter, "Segoe UI", Roboto, sans-serif;
          box-shadow: 0 12px 32px -12px rgba(0,0,0,.4); animation: in .2s ease-out; }
        @keyframes in { from { opacity: 0; transform: translateY(6px); } }
      </style><div role="status"></div>`;
      document.documentElement.appendChild(host);
    }
    const box = host.shadowRoot.querySelector('div');
    box.textContent = message;
    box.style.cssText = opts.quiet ? 'background:#fff;color:#0a0a0a;box-shadow:0 0 0 1px rgba(0,0,0,.08),0 8px 24px -12px rgba(0,0,0,.3)' : '';
    clearTimeout(showNotice.t);
    if (!opts.sticky) showNotice.t = setTimeout(() => host.remove(), 7000);
  }
  function hideNotice() { clearTimeout(showNotice.t); document.querySelector('socratic-ai-notice')?.remove(); }

  // ---------------------------------------------------------------- overlay
  const ICONS = {
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>',
    clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.5-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M9 6v12M15 6v12"/></svg>',
    book: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z"/><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.01"/></svg>',
    spinner: '<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="1.5 3.6"><circle cx="12" cy="12" r="9"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  };

  const overlay = {
    open: false,
    host: null,
    shadow: null,
    session: null,
    view: 'chat',       // chat | quiz | result | success
    busy: false,
    error: null,        // { message, retry }
    quizAnswers: [],
    quizResult: null,
    composerEl: null,   // site composer, refocused on exit
    prevOverflow: '',
    guard: null,
  };

  let cssText = null;
  async function loadCss() {
    if (cssText !== null) return cssText;
    try { cssText = await (await fetch(chrome.runtime.getURL('content/overlay.css'))).text(); }
    catch { cssText = ''; }
    return cssText;
  }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

  async function mountOverlay() {
    if (overlay.open) return;
    const host = document.createElement('socratic-ai-overlay');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = await loadCss();
    const root = document.createElement('div');
    root.className = 'root';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', 'SocraticAI tutor');
    shadow.append(style, root);
    document.documentElement.appendChild(host);

    overlay.host = host;
    overlay.shadow = shadow;
    overlay.root = root;
    overlay.open = true;
    overlay.composerEl = findComposer();
    overlay.shownMsgs = 0;
    overlay.lastView = null;
    overlay.exitChoice = null;
    wireShadowEvents();

    // Lock the page: no focus, no clicks, no scroll.
    if (document.body) document.body.inert = true;
    overlay.prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';

    // If the page (or the student via devtools) removes the overlay, put it back.
    overlay.guard = new MutationObserver(() => {
      if (overlay.open && !host.isConnected) document.documentElement.appendChild(host);
      if (overlay.open && document.body && !document.body.inert) document.body.inert = true;
    });
    overlay.guard.observe(document.documentElement, { childList: true, subtree: false, attributes: false });
    if (document.body) overlay.guard.observe(document.body, { attributes: true, attributeFilter: ['inert'] });
  }

  // nextPrompt: text to leave in the site's chat box. Defaults to the original prompt;
  // a different text (a "next step" chosen on the success screen) replaces the box contents.
  function unmountOverlay(nextPrompt) {
    if (!overlay.open) return;
    overlay.guard?.disconnect();
    overlay.host?.remove();
    overlay.open = false;
    const original = overlay.session?.initialPrompt || '';
    overlay.session = null;
    clearFiles();
    if (document.body) document.body.inert = false;
    document.documentElement.style.overflow = overlay.prevOverflow;
    const c = (overlay.composerEl?.isConnected && overlay.composerEl) || findComposer();
    if (c) restorePrompt(c, nextPrompt || original, Boolean(nextPrompt && nextPrompt !== original));
    // That exact text may be sent once without being caught again (edited text is checked normally).
    grace = { text: (c && composerText(c)) || nextPrompt || original, until: Date.now() + 10 * 60 * 1000 };
  }

  // Leave the prompt in the site's chat box, editable, caret at the end. The original prompt is
  // normally still there (submission was blocked); after a reload the box is empty, so it's typed back.
  function restorePrompt(c, prompt, replace) {
    c.focus();
    const empty = !composerText(c).trim();
    if (c.tagName === 'TEXTAREA') {
      if ((empty || replace) && prompt) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(c, prompt);
        c.dispatchEvent(new Event('input', { bubbles: true }));
      }
      c.setSelectionRange(c.value.length, c.value.length);
      return;
    }
    try {
      const sel = window.getSelection();
      sel.selectAllChildren(c);
      if (!(replace && !empty)) sel.collapseToEnd();
      // insertText goes through the editor's own input handling (Quill / ProseMirror) and
      // replaces the selection when one is active.
      if ((empty || replace) && prompt && !document.execCommand('insertText', false, prompt)) c.innerText = prompt;
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------- rendering
  function render() {
    const s = overlay.session;
    if (!overlay.root || !s) return;
    const r = overlay.root;
    const prevBody = r.querySelector('.body');
    const draft = r.querySelector('textarea')?.value || '';
    const hadFocus = overlay.shadow.activeElement?.tagName === 'TEXTAREA';
    const atBottom = !prevBody || prevBody.scrollHeight - prevBody.scrollTop - prevBody.clientHeight < 40;

    // Static frame is built once so the backdrop/window entrance animations don't replay.
    if (!r.querySelector('.window')) {
      r.innerHTML = `
        <div class="backdrop"></div>
        <section class="window">
          <header class="titlebar">
            <div class="dots" aria-hidden="true"><span></span><span></span><span></span></div>
            <div class="title"><b>SocraticAI</b><span class="tagline"> - Think Deeper, Learn Forever</span></div>
            <div class="title-actions">
              <span class="pill demo-tag" title="Scripted demo mode — no AI calls" hidden>Demo</span>
              <button class="circle-btn" data-act="admin" title="Researcher unlock" aria-label="Researcher unlock">${ICONS.lock}</button>
            </div>
          </header>
          <div class="body" tabindex="-1"></div>
          <div class="footer-slot"></div>
        </section>`;
    }
    r.querySelector('.demo-tag').hidden = !s.demo;
    const viewChanged = overlay.lastView !== overlay.view;
    r.querySelector('.body').innerHTML = `<div class="thread">${renderBody(s)}</div>`;
    if (viewChanged) r.querySelectorAll('.quiz, .done').forEach(el => el.classList.add('anim'));
    overlay.lastView = overlay.view;
    r.querySelector('.footer-slot').innerHTML = renderFooter(s);

    const body = r.querySelector('.body');
    if (overlay.view === 'chat' && atBottom) body.scrollTop = body.scrollHeight;
    if (viewChanged && overlay.view !== 'chat') body.scrollTop = 0;

    const ta = r.querySelector('textarea');
    if (ta) {
      ta.value = draft;
      autosize(ta);
      if (hadFocus || !overlay.busy) ta.focus();
    }
  }

  // Gray status line in the thread ("Thought ›" style).
  const status = (icon, html, cls = '') => `<div class="status ${cls}">${icon}<span>${html}</span></div>`;

  function renderBody(s) {
    if (overlay.view === 'success') return renderSuccess(s);
    if (overlay.view === 'quiz' || overlay.view === 'result') return renderQuiz(s);

    // The intercepted prompt is the student's first message.
    let html = `<div class="msg student first">
        <span class="tag">${ICONS.pause}Held back from ${esc(site.name)}</span>
        <div class="bubble">${esc(s.initialPrompt)}</div>
      </div>`;
    if (s.topic) html += status(ICONS.book, `Topic <span class="chip">${esc(s.topic)}</span>`);
    s.transcript.forEach((m, i) => {
      const anim = i >= (overlay.shownMsgs || 0) ? ' anim' : '';
      html += m.role === 'tutor'
        ? `<div class="msg tutor${anim}"><div class="bubble">${fmt(m.text)}</div></div>`
        : `<div class="msg student${anim}"><div class="bubble">${esc(m.text)}</div></div>`;
    });
    overlay.shownMsgs = s.transcript.length;
    if (overlay.busy) {
      html += status(ICONS.spinner, `<span class="shimmer">${s.transcript.length ? 'Thinking about your answer…' : 'Reading your question…'}</span>`, 'thinking');
    }
    if (overlay.error) {
      html += status(ICONS.alert, `${esc(overlay.error.message)}${overlay.error.retry ? ' <button class="link" data-act="retry">Try again</button>' : ''}`, 'error');
    }
    return html;
  }

  function renderFooter(s) {
    if (overlay.view === 'success') return renderSuccessFooter();
    if (overlay.view === 'quiz' || overlay.view === 'result') return renderQuizFooter(s);

    const studentTurns = s.transcript.filter(m => m.role === 'student').length;
    const left = Math.max(0, (s.minExchanges || 3) - studentTurns);
    const quizChip = s.readyForQuiz
      ? `<button class="chip-btn ready" data-act="quiz" ${overlay.busy ? 'disabled' : ''}>${ICONS.check}I'm ready for the quiz</button>`
      : `<span class="chip-btn locked" title="Keep answering to unlock the quiz">${ICONS.lock}Quiz unlocks after ${left || 1} more ${left === 1 ? 'answer' : 'answers'}</span>`;
    return `
      <footer class="footer">
        <div class="composer">
          <textarea rows="1" placeholder="Explain your thinking…" aria-label="Your answer" maxlength="2000"></textarea>
          <div class="toolbar">
            <button class="tool" disabled title="Attachments (coming soon)" aria-label="Attach file (coming soon)">${ICONS.plus}</button>
            ${quizChip}
            <span class="spacer"></span>
            <button class="circle-btn" disabled title="Voice input (coming soon)" aria-label="Voice input (coming soon)">${ICONS.mic}</button>
            <button class="send" data-act="send" aria-label="Send" disabled>${ICONS.send}</button>
          </div>
        </div>
        <p class="hint">SocraticAI won't give you the answer — it helps you find it.</p>
      </footer>`;
  }

  function renderQuiz(s) {
    const quiz = s.quiz || overlay.quizResult?.questions || [];
    const res = overlay.view === 'result' ? overlay.quizResult : null;
    if (overlay.busy && !quiz.length) {
      return status(ICONS.spinner, `<span class="shimmer">Writing a quick check about ${esc(s.topic || 'what you discussed')}…</span>`, 'thinking');
    }
    if (overlay.error && !quiz.length) {
      return status(ICONS.alert, `${esc(overlay.error.message)} <button class="link" data-act="retry">Try again</button>`, 'error');
    }
    const keys = ['A', 'B', 'C', 'D'];
    const head = res
      ? (res.passed ? 'All correct' : `${res.correct} of ${res.total} correct`)
      : 'Quick check';
    const sub = res
      ? (res.passed ? 'You really understand this.' : "Almost. Let's talk it through a little more, then try again.")
      : `${quiz.length} ${quiz.length === 1 ? 'question' : 'questions'} · get ${quiz.length === 1 ? 'it' : 'them all'} right to continue`;
    let html = `<div class="quiz"><div class="quiz-head"><h2>${head}</h2><p>${sub}</p></div>`;
    quiz.forEach((q, qi) => {
      const fb = res?.feedback[qi];
      html += `<section class="q"><h3><span class="q-num">${qi + 1}</span>${esc(q.question)}</h3><div class="choices" role="radiogroup" aria-label="Question ${qi + 1}">`;
      q.choices.forEach((c, ci) => {
        const picked = overlay.quizAnswers[qi] === ci;
        // When wrong, don't reveal the right answer — the student goes back to reasoning.
        const cls = fb ? (picked ? (fb.correct ? 'correct' : 'wrong') : '') : (picked ? 'selected' : '');
        html += `<button class="choice ${cls}" role="radio" aria-checked="${picked}" data-act="pick" data-q="${qi}" data-c="${ci}" ${res ? 'disabled' : ''}><kbd class="key">${keys[ci]}</kbd><span>${esc(c)}</span></button>`;
      });
      html += `</div>${fb && fb.correct && fb.explanation ? `<p class="explain">${ICONS.check}${esc(fb.explanation)}</p>` : ''}</section>`;
    });
    if (overlay.error) html += status(ICONS.alert, esc(overlay.error.message), 'error');
    return html + '</div>';
  }

  function renderQuizFooter(s) {
    const quiz = s.quiz || overlay.quizResult?.questions || [];
    const res = overlay.view === 'result' ? overlay.quizResult : null;
    const answered = quiz.filter((_, i) => Number.isInteger(overlay.quizAnswers[i])).length;
    let inner;
    if (res && res.passed) inner = `<span class="muted">${ICONS.check} Unlocking…</span>`;
    else if (res) inner = `<span class="muted">The right answers stay hidden so you can work them out.</span><button class="btn primary" data-act="back">Back to discussion</button>`;
    else if (!quiz.length) inner = `<button class="btn ghost" data-act="back">Keep discussing</button>`;
    else inner = `<button class="btn ghost" data-act="back" ${overlay.busy ? 'disabled' : ''}>Keep discussing</button>
      <span class="spacer"></span>
      <span class="muted">${answered}/${quiz.length} answered</span>
      <button class="btn primary" data-act="submit" ${answered < quiz.length || overlay.busy ? 'disabled' : ''}>Submit</button>`;
    return `<footer class="footer"><div class="actionbar">${inner}</div></footer>`;
  }

  // Learning-oriented follow-ups offered after the quiz. The first keeps the original question.
  function nextSteps(s) {
    const topic = s.topic || 'this';
    const lastStudent = [...(s.transcript || [])].reverse().find(m => m.role === 'student')?.text || '';
    const steps = [{ id: 'original', label: 'My original question', text: s.initialPrompt }];
    if (lastStudent) {
      steps.push({ id: 'check', label: 'Check my explanation', text: `Check my understanding of ${topic}. Here's how I'd explain it: "${lastStudent}" Is that right, and what am I missing?` });
    }
    steps.push({ id: 'example', label: 'Give me an everyday example', text: `Give me an everyday example of ${topic}, then ask me one question to test my understanding.` });
    return steps;
  }

  function renderSuccess(s) {
    const res = overlay.quizResult;
    const ideas = (res?.feedback || []).map(f => f.explanation).filter(Boolean);
    const steps = nextSteps(s);
    const pick = overlay.exitChoice || 'original';
    return `<div class="done">
      <p class="eyebrow">${ICONS.check}Quiz passed${res ? ` · ${res.correct} of ${res.total}` : ''}</p>
      <h2>${s.topic ? `You worked out ${esc(s.topic)}` : 'You worked it out'}</h2>
      ${ideas.length ? `<section class="done-sec"><h3>Key ideas</h3><ul class="ideas">${ideas.map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>` : ''}
      <section class="done-sec"><h3>Next, ask ${esc(site.name)}</h3>
        <div class="steps-list" role="radiogroup" aria-label="What to ask next">
          ${steps.map(st => `<button class="step-row ${pick === st.id ? 'selected' : ''}" role="radio" aria-checked="${pick === st.id}" data-act="next" data-id="${st.id}">
              <span class="radio" aria-hidden="true"></span>
              <span class="step-text"><b>${esc(st.label)}</b><span>${esc(st.text)}</span></span>
            </button>`).join('')}
        </div>
      </section>
    </div>`;
  }

  function renderSuccessFooter() {
    return `<footer class="footer"><div class="actionbar">
      <span class="muted">It goes into the ${esc(site.name)} chat box. Edit it before sending.</span>
      <button class="btn primary" data-act="exit">Continue to ${esc(site.name)}</button>
    </div></footer>`;
  }

  function autosize(ta) {
    ta.style.height = 'auto';
    ta.style.height = Math.min(140, ta.scrollHeight) + 'px';
    const btn = overlay.root.querySelector('.send');
    if (btn) btn.disabled = !ta.value.trim() || overlay.busy;
  }

  function openAdmin(value = '') {
    const win = overlay.root.querySelector('.window');
    if (!win || win.querySelector('.admin')) return;
    const box = document.createElement('div');
    box.className = 'admin';
    box.innerHTML = `<h3>Researcher unlock</h3>
      <p>${config?.hasPin ? 'Enter the researcher PIN to end this session.' : 'No PIN is set — ask a researcher to set one in the SocraticAI settings.'}</p>
      ${config?.hasPin ? `<input type="password" inputmode="numeric" autocomplete="off" aria-label="Researcher PIN" value="${esc(value)}"><div class="err" hidden>Incorrect PIN</div>` : ''}
      <div class="row"><button class="btn small" data-act="admin-cancel">Cancel</button>${config?.hasPin ? '<button class="btn small primary" data-act="admin-unlock">Unlock</button>' : ''}</div>`;
    win.appendChild(box);
    box.querySelector('input')?.focus();
  }

  // ---------------------------------------------------------------- actions
  async function act(fn, retryable = true) {
    overlay.busy = true;
    overlay.error = null;
    render();
    try {
      await fn();
    } catch (err) {
      overlay.error = { message: err.message || 'Something went wrong.', retry: retryable ? () => act(fn, retryable) : null };
    } finally {
      overlay.busy = false;
      if (overlay.open) render();
    }
  }

  async function launch(prompt, detection, images = []) {
    clearFiles();
    await mountOverlay();
    overlay.view = 'chat';
    overlay.quizAnswers = [];
    overlay.quizResult = null;
    overlay.session = { initialPrompt: prompt, topic: '', transcript: [], readyForQuiz: false, demo: false };
    render();
    await act(async () => {
      overlay.session = await send('startSession', { prompt, detection, images, site: siteKey, host: location.hostname });
      if (!overlay.session.transcript.length) overlay.session = await send('tutorNext', { sessionId: overlay.session.id });
    });
  }

  async function resume(session) {
    await mountOverlay();
    overlay.session = session;
    overlay.view = session.quiz ? 'quiz' : 'chat';
    overlay.quizAnswers = [];
    overlay.quizResult = null;
    render();
    const last = session.transcript[session.transcript.length - 1];
    if (!session.quiz && (!last || last.role === 'student')) {
      await act(async () => { overlay.session = await send('tutorNext', { sessionId: session.id }); });
    }
  }

  async function onClick(e) {
    const t = e.target.closest('[data-act]');
    if (!t || t.disabled) return;
    const s = overlay.session;
    switch (t.dataset.act) {
      case 'send': return sendStudent();
      case 'retry': return overlay.error?.retry?.();
      case 'quiz':
        overlay.view = 'quiz';
        overlay.quizAnswers = [];
        overlay.quizResult = null;
        return act(async () => { overlay.session = await send('startQuiz', { sessionId: s.id }); });
      case 'pick':
        overlay.quizAnswers[+t.dataset.q] = +t.dataset.c;
        return render();
      case 'submit':
        return act(async () => {
          const questions = s.quiz;
          const res = await send('submitQuiz', { sessionId: s.id, responses: overlay.quizAnswers });
          overlay.quizResult = { ...res, questions };
          overlay.session = { ...res.session, quiz: null };
          overlay.view = 'result';
          if (res.passed) setTimeout(() => { overlay.view = 'success'; render(); }, 1400);
        }, false);
      case 'back':
        overlay.view = 'chat';
        overlay.error = null;
        overlay.quizAnswers = [];
        overlay.quizResult = null;
        return render();
      case 'next':
        overlay.exitChoice = t.dataset.id;
        return render();
      case 'exit': {
        const step = nextSteps(s).find(x => x.id === (overlay.exitChoice || 'original'));
        send('recordExit', { sessionId: s.id, choice: step.id }).catch(() => {});
        return unmountOverlay(step.text);
      }
      case 'admin':
        return overlay.root.querySelector('.admin') ? overlay.root.querySelector('.admin').remove() : openAdmin();
      case 'admin-cancel':
        return overlay.root.querySelector('.admin')?.remove();
      case 'admin-unlock': return adminUnlock();
    }
  }

  async function adminUnlock() {
    const box = overlay.root.querySelector('.admin');
    const pin = box?.querySelector('input')?.value || '';
    try {
      const res = await send('adminUnlock', { sessionId: overlay.session.id, pin });
      if (res.ok) return unmountOverlay();
    } catch { /* fall through */ }
    const err = box?.querySelector('.err');
    if (err) err.hidden = false;
  }

  function sendStudent() {
    const ta = overlay.root.querySelector('textarea');
    const text = ta?.value.trim();
    if (!text || overlay.busy) return;
    ta.value = '';
    const s = overlay.session;
    // Optimistic append so the bubble shows immediately.
    overlay.session = { ...s, transcript: [...s.transcript, { role: 'student', text, at: new Date().toISOString() }] };
    let sent = false;
    act(async () => {
      if (!sent) {
        overlay.session = await send('studentMessage', { sessionId: s.id, text });
        sent = true;
      } else {
        overlay.session = await send('tutorNext', { sessionId: s.id });
      }
    });
  }

  // Delegated listeners on the shadow root (re-rendering replaces children).
  function wireShadowEvents() {
    const sh = overlay.shadow;
    sh.addEventListener('click', onClick);
    sh.addEventListener('input', e => { if (e.target.tagName === 'TEXTAREA') autosize(e.target); });
    sh.addEventListener('keydown', e => {
      if (e.target.tagName === 'TEXTAREA' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendStudent();
      } else if (e.target.closest?.('.admin') && e.key === 'Enter') {
        e.preventDefault();
        adminUnlock();
      } else if (e.key === 'Escape') {
        // The dialogue cannot be dismissed; Escape only closes the PIN box.
        e.preventDefault();
        overlay.root.querySelector('.admin')?.remove();
      }
      e.stopPropagation(); // keep keystrokes away from the host page
    });
  }

  // ---------------------------------------------------------------- lock sync across tabs
  async function syncActive() {
    try {
      const active = await send('getActiveSession');
      if (active && !overlay.open && document.visibilityState === 'visible') resume(active);
      // Unlocked from another tab (e.g. researcher PIN). Never close mid-submit or on the result screens.
      if (!active && overlay.open && !overlay.busy && !['quiz', 'result', 'success'].includes(overlay.view)) unmountOverlay();
    } catch { /* extension reloaded */ }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.settings) loadConfig();
    if (changes.activeSessionId) syncActive();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncActive(); });

  loadConfig().then(syncActive);
})();
