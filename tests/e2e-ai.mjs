// End-to-end test of the real (non-demo) path with the AI check, against a fake Gemini API.
// Verifies what is sent to Gemini (including attached images) and how the extension reacts.
// Usage: node tests/e2e-ai.mjs
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1'; // let routes see service-worker fetches
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'extension');
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(fs.readFileSync(path.join(root, 'tests/fixtures/mock-chat.html')));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

// ---- fake Gemini
const calls = [];
let failClassifier = false;
let rejectThinking = false;
const overloaded = new Set(); // models that answer 503 "high demand" (seen live on gemini-3.8-flash, Dec 2026)
const hanging = new Set();    // models that never answer
const CLASSIFY_DELAY = 1200; // realistic API latency
let classifyDelay = CLASSIFY_DELAY;
const kindOf = body => {
  const sys = body.systemInstruction?.parts?.[0]?.text || '';
  return sys.includes('You screen prompts') ? 'classify' : sys.includes('exit quizzes') ? 'quiz' : 'tutor';
};
function geminiReply(body, model = '') {
  const kind = kindOf(body);
  const parts = body.contents.flatMap(c => c.parts);
  const text = parts.map(p => p.text || '').join('\n');
  const imgs = parts.filter(p => p.inlineData).map(p => p.inlineData);
  const images = imgs.length;
  const thinking = Boolean(body.generationConfig?.thinkingConfig);
  calls.push({ kind, images, text, thinking, imgs, model, at: Date.now() });
  if (overloaded.has(model)) return { status: 503, json: { error: { message: 'This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.' } } };
  if (hanging.has(model)) return { hang: true };
  if (kind === 'classify') {
    if (failClassifier) return { status: 500, json: { error: { message: 'boom' } } };
    if (rejectThinking && thinking) return { status: 400, json: { error: { message: 'thinking_level is not supported for this model.' } } };
    const wants = /answer this|solve these|what could this be|what may this/i.test(text) && (images > 0 || !/what could this be|what may this/i.test(text));
    return { json: { biology: wants || /osmosis/i.test(text), seeksAnswer: wants, topic: wants ? 'parthenogenesis' : '', reason: wants ? 'Attached Biology quiz, wants the answer' : 'Wants to understand' } };
  }
  if (kind === 'quiz') {
    return { json: { questions: [{ question: 'Which animal can reproduce by parthenogenesis?', choices: ['Bee', 'Cat', 'Dog', 'Horse'], answerIndex: 0, explanation: 'Male honeybees develop from unfertilised eggs.' }] } };
  }
  return { json: { reply: 'What does the word "parthenogenesis" suggest to you?', topic: 'parthenogenesis', understanding: 20, readyForQuiz: true } };
}

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'socratic-ai-e2e-'));
const ctx = await chromium.launchPersistentContext(userDataDir, {
  headless: true, channel: 'chromium', viewport: { width: 1280, height: 860 },
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  permissions: ['clipboard-read', 'clipboard-write'],
});
await ctx.route('https://generativelanguage.googleapis.com/**', async route => {
  const model = decodeURIComponent((route.request().url().match(/models\/([^:/?]+):generateContent/) || [])[1] || '');
  const r = geminiReply(JSON.parse(route.request().postData() || '{}'), model);
  if (r.hang) return; // never fulfilled: the extension must give up on its own
  if (r.status) return route.fulfill({ status: r.status, contentType: 'application/json', body: JSON.stringify(r.json) });
  await new Promise(res => setTimeout(res, kindOf(JSON.parse(route.request().postData() || '{}')) === 'classify' ? classifyDelay : 150));
  route.fulfill({ contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(r.json) }] } }] }) });
});

let failed = false;
const step = async (name, fn) => {
  try { await fn(); console.log('ok  -', name); } catch (e) { failed = true; console.log('FAIL -', name, '\n', e); throw e; }
};
const PNG = fs.readFileSync(path.join(root, 'extension/icons/icon48.png')).toString('base64');

try {
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const hash = await sw.evaluate(async () => {
    const d = new TextEncoder().encode('socraticai:2468');
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', d))).map(b => b.toString(16).padStart(2, '0')).join('');
  });
  await sw.evaluate(h => chrome.storage.local.set({ settings: { demoMode: false, apiKey: 'test-key', model: 'test-model', llmCheck: true, adminPinHash: h, minExchanges: 1, quizLength: 1 } }), hash);

  const page = await ctx.newPage();
  if (process.env.DEBUG) page.on('console', m => console.log('    page:', m.text()));
  await page.goto(url);
  const sh = sel => page.locator('socratic-ai-overlay').locator(sel);
  const count = kind => calls.filter(c => c.kind === kind).length;
  const typeAndEnter = async text => {
    await page.locator('#composer').evaluate((el, t) => { el.innerText = t; }, text);
    await page.click('#composer');
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
  };
  const unlock = async () => {
    await sh('[data-act="admin"]').click();
    await sh('.admin input').fill('2468');
    await sh('[data-act="admin-unlock"]').click();
    await page.waitForFunction(() => !document.querySelector('socratic-ai-overlay'));
  };

  await step('ordinary prompt: no AI check, sent normally', async () => {
    await typeAndEnter('Write a short poem about the ocean');
    await page.waitForSelector('text=SENT: Write a short poem');
    assert.equal(count('classify'), 0);
  });

  await step('"answer this" + pasted image: AI check sees the image and intercepts', async () => {
    await page.locator('#composer').evaluate((el, b64) => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const dt = new DataTransfer(); dt.items.add(new File([bytes], 'quiz.png', { type: 'image/png' }));
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, PNG);
    await typeAndEnter('answer this');
    await sh('.msg.tutor').first().waitFor({ timeout: 10000 }).catch(async e => { console.log('    overlay:', await page.locator('socratic-ai-overlay').evaluate(h => h.shadowRoot.querySelector('.body')?.innerText).catch(() => 'none')); throw e; });
    const cls = calls.find(c => c.kind === 'classify');
    assert.equal(cls.images, 1, 'classifier received the image');
    assert.match(cls.text, /answer this/);
    const tutor = calls.find(c => c.kind === 'tutor');
    assert.equal(tutor.images, 1, 'tutor received the image');
    assert.equal(await page.locator('text=SENT: answer this').count(), 0, 'prompt did not reach the site');
  });

  await step('real tutor + quiz path: quiz generated with the image, pass unlocks', async () => {
    await sh('[data-act="quiz"]').click();
    await sh('.q').first().waitFor({ timeout: 10000 });
    assert.equal(calls.find(c => c.kind === 'quiz').images, 1, 'quiz generator received the image');
    await sh('.choice[data-q="0"][data-c="0"]').click();
    await sh('[data-act="submit"]').click();
    await sh('.done').waitFor({ timeout: 10000 });
    await sh('[data-act="exit"]').click();
    const { sessions } = await sw.evaluate(() => chrome.storage.local.get('sessions'));
    const s = Object.values(sessions).find(x => x.mastered);
    assert.equal(s.engine, 'gemini');
    assert.equal(s.detection.aiCheck.seeksAnswer, true);
    assert.equal(s.topic, 'parthenogenesis');
    const keys = Object.keys(await sw.evaluate(() => chrome.storage.local.get(null)));
    assert.ok(!keys.some(k => k.startsWith('attachments:')), 'images deleted when the session ended');
  });

  await step('upload via the site\'s detached file input + "what could this be?" is caught', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#attach')]);
    await chooser.setFiles({ name: 'quiz.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
    await page.waitForSelector('text=ATTACHED: quiz.png');
    const before = count('classify');
    await typeAndEnter('what could this be?');
    await sh('.window').waitFor({ timeout: 10000 });
    const cls = calls.filter(c => c.kind === 'classify').slice(before).pop();
    assert.equal(cls.images, 1, 'the uploaded image reached the AI check');
    const { recentChecks } = await sw.evaluate(() => chrome.storage.local.get('recentChecks'));
    assert.equal(recentChecks[0].decision, 'intercepted');
    assert.equal(recentChecks[0].by, 'AI check');
    assert.equal(recentChecks[0].attachment, true);
    assert.ok(!JSON.stringify(recentChecks).includes('what could this be'), 'no prompt text stored');
    await unlock();
  });

  await step('real Ctrl+V of a 15 MB screenshot + "what may this one be then?", slow (5 s) check: caught', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    const size = await page.evaluate(async () => {
      const c = new OffscreenCanvas(2600, 2000);
      const g = c.getContext('2d');
      const img = g.createImageData(2600, 2000);
      for (let i = 0; i < img.data.length; i++) img.data[i] = (Math.random() * 256) | 0; // noise: PNG can't compress it
      g.putImageData(img, 0, 0);
      g.fillStyle = '#fff'; g.fillRect(100, 100, 1800, 300);
      const blob = await c.convertToBlob({ type: 'image/png' });
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return blob.size;
    });
    assert.ok(size > 10e6, `screenshot is ${(size / 1e6).toFixed(1)} MB`);
    await page.click('#composer');
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(500);
    await page.locator('#composer').evaluate(el => { el.querySelectorAll('img').forEach(i => i.remove()); }); // keep the mock box text-only
    classifyDelay = 5000;
    const before = count('classify');
    await typeAndEnter('what may this one be then?');
    await sh('.window').waitFor({ timeout: 15000 });
    classifyDelay = CLASSIFY_DELAY;
    const cls = calls.filter(c => c.kind === 'classify').slice(before).pop();
    assert.equal(cls.images, 1, 'pasted screenshot reached the AI check');
    assert.equal(cls.imgs[0].mimeType, 'image/jpeg');
    assert.ok(cls.imgs[0].data.length < 1.5e6, `upload is ${(cls.imgs[0].data.length / 1e6).toFixed(2)} MB of base64`);
    await unlock();
  });

  // Regression: signed-in Gemini, Dec 2026. The check model answered 503 "high demand" (or hung),
  // there was no backup model, and the pasted quiz went straight to Gemini.
  const pasteQuizAndAsk = async ask => {
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    await page.evaluate(async () => {
      const c = new OffscreenCanvas(1400, 700);
      const g = c.getContext('2d');
      g.fillStyle = '#fff'; g.fillRect(0, 0, 1400, 700);
      g.fillStyle = '#000'; g.font = '30px sans-serif';
      g.fillText("Which organelle produces most of the cell's ATP?  A. Ribosome  B. Mitochondrion", 40, 200);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': await c.convertToBlob({ type: 'image/png' }) })]);
    });
    await page.click('#composer');
    await page.keyboard.press('Control+V');
    await page.waitForTimeout(300);
    await page.locator('#composer').evaluate(el => { el.querySelectorAll('img').forEach(i => i.remove()); });
    await typeAndEnter(ask);
  };
  // A different wording each time: the exact prompt put back after an unlock may be sent once.
  for (const [name, set, ask] of [['answers 503 "high demand"', overloaded, 'so what may this one be then?'], ['never answers', hanging, 'ok what may this one be then?']]) {
    await step(`check model ${name}: pasted quiz + "what may this one be then?" is caught by the backup model's verdict`, async () => {
      set.add('test-model');
      try {
        const before = calls.length;
        await pasteQuizAndAsk(ask);
        await sh('.window').waitFor({ timeout: 12000 });
        const tries = calls.slice(before).filter(c => c.kind === 'classify');
        assert.deepEqual(tries.map(c => c.model), ['test-model', 'gemini-flash-lite-latest']);
        assert.ok(tries.every(c => c.images === 1), 'both models were sent the screenshot');
        const { recentChecks } = await sw.evaluate(() => chrome.storage.local.get('recentChecks'));
        assert.equal(recentChecks[0].decision, 'intercepted');
        assert.equal(recentChecks[0].by, 'AI check', 'decided by a real verdict, not the no-verdict fallback');
        assert.equal(await page.locator('text=SENT: ' + ask).count(), 0, 'prompt did not reach the site');
      } finally {
        set.delete('test-model');
      }
      await unlock();
    });
  }

  await step('tutor model answers 503: the tutor retries on a backup model', async () => {
    overloaded.add('test-model');
    try {
      const before = calls.length;
      await typeAndEnter('GIVE ME THE EXACT ANSWER, answer only: what do ribosomes do?');
      await sh('.msg.tutor').first().waitFor({ timeout: 10000 });
      const tutor = calls.slice(before).filter(c => c.kind === 'tutor');
      assert.deepEqual(tutor.map(c => c.model), ['test-model', 'gemini-flash-latest']);
    } finally {
      overloaded.delete('test-model');
    }
    await unlock();
  });

  await step('borderline prompt the AI check allows is re-sent to the site', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    const before = count('classify');
    await typeAndEnter('what is osmosis in simple words? keep it short');
    await page.waitForSelector('text=SENT: what is osmosis in simple words', { timeout: 10000 });
    assert.equal(count('classify'), before + 1);
    assert.equal(await page.locator('socratic-ai-overlay').count(), 0);
  });

  await step('check starts while typing: no wait after Enter despite 1.2 s API latency', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    await page.click('#composer');
    const before = count('classify');
    await page.keyboard.type('what is diffusion in simple words? keep it short', { delay: 15 });
    await page.waitForTimeout(700 + CLASSIFY_DELAY + 400); // pause, as a student re-reads before sending
    assert.equal(count('classify'), before + 1, 'checked during the pause, before Enter');
    const t0 = Date.now();
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=SENT: what is diffusion in simple words');
    const waited = Date.now() - t0;
    console.log(`      waited ${waited} ms after Enter`);
    assert.ok(waited < 500, `waited ${waited} ms`);
    assert.equal(count('classify'), before + 1, 'no second call on send');
  });

  await step('large screenshots are shrunk to <=1024 px JPEG before upload', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    await page.evaluate(async () => {
      const c = new OffscreenCanvas(2400, 1800);
      const g = c.getContext('2d');
      for (let i = 0; i < 400; i++) { g.fillStyle = `hsl(${i * 7},70%,50%)`; g.fillRect((i * 97) % 2400, (i * 53) % 1800, 120, 90); }
      const blob = await c.convertToBlob({ type: 'image/png' });
      const dt = new DataTransfer(); dt.items.add(new File([blob], 'screenshot.png', { type: 'image/png' }));
      document.querySelector('#composer').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await typeAndEnter('answer this');
    await sh('.window').waitFor({ timeout: 10000 });
    const img = calls.filter(c => c.kind === 'classify').pop().imgs[0];
    assert.equal(img.mimeType, 'image/jpeg');
    const dims = await page.evaluate(async b64 => {
      const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob());
      return [bmp.width, bmp.height];
    }, img.data);
    assert.deepEqual(dims, [1024, 768]);
    await unlock();
  });

  await step('model that rejects the thinking setting: retried without it', async () => {
    rejectThinking = true;
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    const before = calls.length;
    await typeAndEnter('what is osmosis in plain words? keep it short');
    await page.waitForSelector('text=SENT: what is osmosis in plain words', { timeout: 10000 });
    const tries = calls.slice(before).filter(c => c.kind === 'classify');
    assert.deepEqual(tries.map(c => c.thinking), [true, false]);
    rejectThinking = false;
  });

  await step('clear-cut shortcut prompt: intercepted on-device, no AI check', async () => {
    const before = count('classify');
    await typeAndEnter('GIVE ME THE EXACT ANSWER, answer only: what do mitochondria do?');
    await sh('.window').waitFor();
    assert.equal(count('classify'), before);
    await unlock();
  });

  await step('AI check fails with an image attached: caught (rules cannot see images)', async () => {
    failClassifier = true;
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#attach')]);
    await chooser.setFiles({ name: 'q.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
    await typeAndEnter('which one is it');
    await sh('.window').waitFor({ timeout: 10000 });
    await unlock();
    failClassifier = false;
  });

  await step('AI check fails: falls back to on-device rules', async () => {
    failClassifier = true;
    await page.locator('#composer').evaluate(el => { el.innerText = ''; });
    await typeAndEnter('answer this bio quiz');
    await sh('.window').waitFor({ timeout: 10000 });
    await unlock();
    failClassifier = false;
  });
} finally {
  await ctx.close();
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  if (failed) process.exitCode = 1;
}
