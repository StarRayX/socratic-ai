// Live check on gemini.google.com of the AI-check path (re-send + image), with SocraticAI's own
// Gemini API calls answered by a fake. Needs internet. Usage: node tests/live-gemini-ai.cjs
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';
const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const ext = path.resolve(__dirname, '..', 'extension');
const log = (...a) => console.log(...a);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-ai-'));
  const ctx = await chromium.launchPersistentContext(dir, { headless: true, channel: 'chromium', viewport: { width: 1400, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const calls = [];
  await ctx.route('https://generativelanguage.googleapis.com/**', route => {
    const body = JSON.parse(route.request().postData() || '{}');
    const sys = body.systemInstruction?.parts?.[0]?.text || '';
    const text = body.contents.flatMap(c => c.parts).map(p => p.text || '').join(' ');
    const images = body.contents.flatMap(c => c.parts).filter(p => p.inlineData).length;
    let out;
    if (sys.includes('You screen prompts')) {
      calls.push({ kind: 'classify', images });
      const wants = /answer this/i.test(text);
      out = { biology: wants, seeksAnswer: wants, topic: wants ? 'parthenogenesis' : '', reason: wants ? 'Attached Biology quiz' : 'Wants to understand' };
    } else out = { reply: 'Look at the question in your picture. What does "parthenogenesis" mean?', topic: 'parthenogenesis', understanding: 10, readyForQuiz: false };
    const reply = () => route.fulfill({ contentType: 'application/json', body: JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(out) }] } }] }) });
    if (sys.includes('You screen prompts')) setTimeout(reply, 1200); else reply(); // realistic check latency
  });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const hash = await sw.evaluate(async () => { const d = new TextEncoder().encode('socraticai:2468'); return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', d))).map(b => b.toString(16).padStart(2, '0')).join(''); });
  await sw.evaluate(h => chrome.storage.local.set({ settings: { demoMode: false, apiKey: 'test-key', model: 'test-model', llmCheck: true, adminPinHash: h } }), hash);

  const page = await ctx.newPage();
  page.on('console', m => { if (m.text().startsWith('[SocraticAI]')) log('    console:', m.text()); });
  await page.goto('https://gemini.google.com/app', { waitUntil: 'domcontentloaded' });
  const ed = page.locator('div.ql-editor[contenteditable="true"]').first();
  await ed.waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  const ov = sel => page.locator('socratic-ai-overlay').locator(sel);

  // A) borderline prompt the AI check allows → SocraticAI re-sends it on Gemini
  await ed.click(); await page.keyboard.type('what is osmosis in simple words? keep it short');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(6000);
  const sent = await page.evaluate(() => [...document.querySelectorAll('user-query, .query-text')].some(e => /osmosis in simple words/.test(e.innerText)));
  log('A allowed by AI check → re-sent to Gemini:', sent, '| overlay:', await page.locator('socratic-ai-overlay').count(), '| box now:', JSON.stringify(await ed.innerText()));
  await page.screenshot({ path: path.join(os.tmpdir(), 'live-ai-A.png') });

  // Let Gemini finish answering A (it accepts no new prompt while the Stop button shows).
  await page.waitForFunction(() => !document.querySelector('button[aria-label="Stop response"]'), null, { timeout: 60000 }).catch(() => {});
  // C) check starts while typing in Gemini's editor: nearly no wait after Enter
  await ed.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
  const before = calls.length;
  await page.keyboard.type('what is diffusion in simple words? keep it short', { delay: 20 });
  await page.waitForTimeout(2600);
  const early = calls.length > before;
  const t0 = Date.now();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => [...document.querySelectorAll('user-query, .query-text')].some(e => /diffusion in simple words/.test(e.innerText)), null, { timeout: 15000 });
  log('C checked while typing:', early, '| wait after Enter until Gemini got it:', Date.now() - t0, 'ms');

  // B) "answer this" + pasted image → AI check with image → intercepted, tutor gets the image
  await ed.click();
  await page.evaluate(b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'quiz.png', { type: 'image/png' }));
    document.querySelector('div.ql-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, fs.readFileSync(path.join(ext, 'icons/icon48.png')).toString('base64'));
  await page.waitForTimeout(800);
  await ed.click(); await page.keyboard.type('answer this');
  await page.keyboard.press('Enter');
  await ov('.msg.tutor').first().waitFor({ timeout: 15000 }).catch(() => {});
  log('B "answer this" + image → overlay:', await page.locator('socratic-ai-overlay').count(), '| classify calls with image:', calls.filter(c => c.kind === 'classify' && c.images).length);
  if (await page.locator('socratic-ai-overlay').count()) log('  tutor:', JSON.stringify(await ov('.msg.tutor .bubble').first().innerText()));
  await page.screenshot({ path: path.join(os.tmpdir(), 'live-ai-B.png') });
  await ctx.close(); fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1); });
