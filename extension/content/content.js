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
  function shouldIntercept(text) {
    if (!config || !config.enabled || !config.configured) return null;
    if (siteKey !== 'mock' && config.sites && config.sites[siteKey] === false) return null;
    const result = Detector.analyze(text, { biologyOnly: config.biologyOnly, sensitivity: config.sensitivity });
    return result.intercept ? result : null;
  }

  function block(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  }

  function tryIntercept(e, composer) {
    const text = composerText(composer).trim();
    if (!text) return;
    const detection = shouldIntercept(text);
    if (!detection) return;
    block(e);
    launch(text, detection);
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

  // ---------------------------------------------------------------- overlay
  const ICONS = {
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    send: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
    mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/></svg>',
    clip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21 11-8.6 8.6a5 5 0 0 1-7-7l8.5-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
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

  function unmountOverlay() {
    if (!overlay.open) return;
    overlay.guard?.disconnect();
    overlay.host?.remove();
    overlay.open = false;
    const prompt = overlay.session?.initialPrompt || '';
    overlay.session = null;
    if (document.body) document.body.inert = false;
    document.documentElement.style.overflow = overlay.prevOverflow;
    const c = (overlay.composerEl?.isConnected && overlay.composerEl) || findComposer();
    if (c) restorePrompt(c, prompt);
  }

  // Leave the original prompt in the site's chat box, editable, caret at the end.
  // (After a reload the box is empty, so the prompt is typed back in.)
  function restorePrompt(c, prompt) {
    c.focus();
    if (c.tagName === 'TEXTAREA') {
      if (!c.value.trim() && prompt) {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(c, prompt);
        c.dispatchEvent(new Event('input', { bubbles: true }));
      }
      c.setSelectionRange(c.value.length, c.value.length);
      return;
    }
    try {
      const sel = window.getSelection();
      sel.selectAllChildren(c);
      sel.collapseToEnd();
      // insertText goes through the editor's own input handling (Quill / ProseMirror).
      if (!composerText(c).trim() && prompt && !document.execCommand('insertText', false, prompt)) c.innerText = prompt;
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------- rendering
  function stepper() {
    const order = ['chat', 'quiz', 'success'];
    const cur = overlay.view === 'result' ? 'quiz' : overlay.view;
    const idx = order.indexOf(cur);
    const labels = ['Think it through', 'Check understanding', 'Done'];
    return `<div class="steps" aria-label="Progress">${labels.map((l, i) => {
      const cls = i < idx || cur === 'success' ? 'done' : i === idx ? 'active' : '';
      return `${i ? '<span class="step-sep"></span>' : ''}<span class="step ${cls}"><i>${i < idx || cur === 'success' ? '✓' : i + 1}</i>${l}</span>`;
    }).join('')}</div>`;
  }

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
            <span class="demo-tag" title="Scripted demo mode — no AI calls" hidden>Demo</span>
            <div class="title"><b>SocraticAI</b><span class="tagline"> - Think Deeper, Learn Forever</span></div>
            <button class="icon-btn admin-btn" data-act="admin" title="Researcher unlock" aria-label="Researcher unlock">${ICONS.lock}</button>
          </header>
          <div class="contextbar"></div>
          <div class="body" tabindex="-1"></div>
          <div class="footer-slot"></div>
        </section>`;
    }
    r.querySelector('.demo-tag').hidden = !s.demo;
    r.querySelector('.contextbar').innerHTML = `${stepper()}<span class="topic" title="Topic">${esc(s.topic)}</span>`;
    const viewChanged = overlay.lastView !== overlay.view;
    r.querySelector('.body').innerHTML = renderBody(s);
    if (viewChanged) r.querySelectorAll('.q, .success-screen').forEach(el => el.classList.add('anim'));
    overlay.lastView = overlay.view;
    r.querySelector('.footer-slot').innerHTML = overlay.view === 'chat' ? renderFooter(s) : '';

    const body = r.querySelector('.body');
    if (overlay.view === 'chat' && atBottom) body.scrollTop = body.scrollHeight;

    const ta = r.querySelector('textarea');
    if (ta) {
      ta.value = draft;
      autosize(ta);
      if (hadFocus || !overlay.busy) ta.focus();
    }
  }

  function renderBody(s) {
    if (overlay.view === 'success') return renderSuccess();
    if (overlay.view === 'quiz' || overlay.view === 'result') return renderQuiz(s);

    let html = `<div class="original"><span class="label">You asked ${esc(site.name)}</span><q>${esc(s.initialPrompt)}</q></div>`;
    if (!s.transcript.length && !overlay.busy && !overlay.error) {
      html += `<div class="notice info">Let's work this out together instead of jumping to the answer.</div>`;
    }
    s.transcript.forEach((m, i) => {
      const anim = i >= (overlay.shownMsgs || 0) ? ' anim' : '';
      html += m.role === 'tutor'
        ? `<div class="msg tutor${anim}"><div class="avatar" aria-hidden="true">S</div><div class="bubble">${fmt(m.text)}</div></div>`
        : `<div class="msg student${anim}"><div class="bubble">${esc(m.text)}</div></div>`;
    });
    overlay.shownMsgs = s.transcript.length;
    if (overlay.busy) {
      html += `<div class="msg tutor typing" aria-live="polite"><div class="avatar" aria-hidden="true">S</div><div class="bubble"><span></span><span></span><span></span><span class="sr-only">SocraticAI is thinking</span></div></div>`;
    }
    if (overlay.error) {
      html += `<div class="notice error" role="alert"><span>${esc(overlay.error.message)}</span>${overlay.error.retry ? '<button class="btn small" data-act="retry">Try again</button>' : ''}</div>`;
    }
    return html;
  }

  function renderFooter(s) {
    const studentTurns = s.transcript.filter(m => m.role === 'student').length;
    const pct = s.readyForQuiz ? 100 : Math.max(s.understanding || 0, Math.min(90, studentTurns * 30));
    const cta = s.readyForQuiz
      ? `<span>Nice thinking! Show what you've learned.</span><button class="btn primary small" data-act="quiz" ${overlay.busy ? 'disabled' : ''}>I'm ready for the quiz</button>`
      : `<span>Keep going — answer a few questions to unlock the quiz</span><div class="progress" aria-hidden="true"><div style="width:${pct}%"></div></div>`;
    return `
      <footer class="footer">
        <div class="quiz-cta">${cta}</div>
        <div class="composer">
          <button class="icon-btn" disabled title="Attachments (coming soon)" aria-label="Attach file (coming soon)">${ICONS.clip}</button>
          <textarea rows="1" placeholder="Type your thinking…" aria-label="Your answer" maxlength="2000"></textarea>
          <button class="icon-btn" disabled title="Voice input (coming soon)" aria-label="Voice input (coming soon)">${ICONS.mic}</button>
          <button class="send" data-act="send" aria-label="Send" disabled>${ICONS.send}</button>
        </div>
        <div class="hint">SocraticAI won't give you the answer — it helps you find it.</div>
      </footer>`;
  }

  function renderQuiz(s) {
    const quiz = s.quiz || overlay.quizResult?.questions || [];
    const res = overlay.view === 'result' ? overlay.quizResult : null;
    if (overlay.busy && !quiz.length) {
      return `<div class="quiz-head"><h2>Preparing your quiz…</h2><p>Writing questions about ${esc(s.topic || 'what you discussed')}.</p></div>
        <div class="msg tutor typing"><div class="avatar">S</div><div class="bubble"><span></span><span></span><span></span></div></div>`;
    }
    if (overlay.error && !quiz.length) {
      return `<div class="notice error" role="alert"><span>${esc(overlay.error.message)}</span><button class="btn small" data-act="retry">Try again</button></div>
        <div class="quiz-actions"><button class="btn" data-act="back">Back to discussion</button></div>`;
    }
    const keys = ['A', 'B', 'C', 'D'];
    let html = `<div class="quiz-head"><h2>${res ? (res.passed ? 'All correct!' : `${res.correct} of ${res.total} correct`) : 'Quick check'}</h2>
      <p>${res ? (res.passed ? 'You really understand this.' : "Almost — let's talk it through a bit more, then try again.") : `Answer ${quiz.length === 1 ? 'this question' : `all ${quiz.length} questions`} to finish.`}</p></div>`;
    quiz.forEach((q, qi) => {
      const fb = res?.feedback[qi];
      html += `<div class="q"><p class="q-title"><span class="q-num">${qi + 1}</span><span>${esc(q.question)}</span></p><div class="choices" role="radiogroup">`;
      q.choices.forEach((c, ci) => {
        let cls = overlay.quizAnswers[qi] === ci ? 'selected' : '';
        if (fb) cls = fb.correct && overlay.quizAnswers[qi] === ci ? 'correct' : overlay.quizAnswers[qi] === ci ? 'wrong' : '';
        // When wrong, don't reveal the right answer — the student goes back to reasoning.
        html += `<button class="choice ${cls}" role="radio" aria-checked="${overlay.quizAnswers[qi] === ci}" data-act="pick" data-q="${qi}" data-c="${ci}" ${res ? 'disabled' : ''}><span class="key">${keys[ci]}</span><span>${esc(c)}</span></button>`;
      });
      html += `</div>${fb && fb.correct && fb.explanation ? `<p class="explain">${esc(fb.explanation)}</p>` : ''}</div>`;
    });
    if (overlay.error) html += `<div class="notice error" role="alert"><span>${esc(overlay.error.message)}</span></div>`;
    const allAnswered = quiz.length && quiz.every((_, i) => Number.isInteger(overlay.quizAnswers[i]));
    html += `<div class="quiz-actions">${res
      ? (res.passed ? '' : '<button class="btn primary" data-act="back">Back to discussion</button>')
      : `<button class="btn" data-act="back" ${overlay.busy ? 'disabled' : ''}>Not yet — keep discussing</button><button class="btn primary" data-act="submit" ${!allAnswered || overlay.busy ? 'disabled' : ''}>Submit answers</button>`}</div>`;
    return html;
  }

  function renderSuccess() {
    const res = overlay.quizResult;
    return `<div class="success-screen">
      <div class="badge">${ICONS.check}</div>
      <h2>You figured it out!</h2>
      ${res ? `<div class="score">Quiz score <b>${res.correct}/${res.total}</b></div>` : ''}
      <p>Your original question is back in the ${esc(site.name)} chat box. Try asking it in a way that helps you learn — like "explain why" or "check my answer".</p>
      <button class="btn success" data-act="exit">Continue to ${esc(site.name)}</button>
    </div>`;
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

  async function launch(prompt, detection) {
    await mountOverlay();
    overlay.view = 'chat';
    overlay.quizAnswers = [];
    overlay.quizResult = null;
    overlay.session = { initialPrompt: prompt, topic: '', transcript: [], readyForQuiz: false, demo: false };
    render();
    await act(async () => {
      overlay.session = await send('startSession', { prompt, detection, site: siteKey, host: location.hostname });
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
      case 'exit':
        return unmountOverlay();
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
