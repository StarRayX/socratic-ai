const { chromium } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
// Live check against gemini.google.com (signed out, demo mode). Needs internet.
// Usage: node tests/live-gemini.cjs [screenshotDir]
const ext = path.resolve(__dirname, '..', 'extension');
const shots = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'live-shots-'));
const log = (...a) => console.log(...a);
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-'));
  const ctx = await chromium.launchPersistentContext(dir, { headless: true, channel: 'chromium', viewport: { width: 1400, height: 900 },
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`] });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const hash = await sw.evaluate(async () => { const d = new TextEncoder().encode('socraticai:2468'); return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', d))).map(b => b.toString(16).padStart(2, '0')).join(''); });
  const set = p => sw.evaluate(async p => { const { settings } = await chrome.storage.local.get('settings'); await chrome.storage.local.set({ settings: { ...(settings || {}), ...p } }); }, p);
  await set({ demoMode: true, demoDelayMs: 300, adminPinHash: hash });
  for (const pg of ctx.pages()) if (pg.url().includes('options')) await pg.close();

  const page = await ctx.newPage();
  page.on('console', m => { if (m.text().startsWith('[SocraticAI]')) log('    console:', m.text()); });
  await page.goto('https://gemini.google.com/app', { waitUntil: 'domcontentloaded' });
  const ed = page.locator('div.ql-editor[contenteditable="true"]').first();
  await ed.waitFor({ timeout: 30000 });
  await page.waitForTimeout(2500);
  const ov = sel => page.locator('socratic-ai-overlay').locator(sel);
  const overlayOpen = () => page.locator('socratic-ai-overlay').count();
  const geminiResponses = () => page.locator('model-response, message-content').count();
  const unlock = async () => { await ov('[data-act="admin"]').click(); await ov('.admin input').fill('2468'); await ov('[data-act="admin-unlock"]').click(); await page.waitForFunction(() => !document.querySelector('socratic-ai-overlay')); };

  // 1) Enter key, text only
  await ed.click(); await page.keyboard.type('answer this bio quiz');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  log('1 Enter "answer this bio quiz" → overlay:', await overlayOpen(), '| Gemini responses:', await geminiResponses());
  if (await overlayOpen()) { await page.screenshot({ path: shots + '/live-1-enter.png' }); await unlock(); }
  log('  prompt still in Gemini box after unlock:', JSON.stringify(await ed.innerText()));

  // 2) Send button click
  const sendBtn = await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(b => /send/i.test(b.getAttribute('aria-label') || '')); return b && { aria: b.getAttribute('aria-label'), cls: b.className }; });
  log('2 send button on page:', JSON.stringify(sendBtn));
  await ed.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
  await page.keyboard.type('just give me the answer: what is osmosis');
  await page.locator('button[aria-label*="Send" i]').first().click();
  await page.waitForTimeout(2000);
  log('  click Send → overlay:', await overlayOpen(), '| Gemini responses:', await geminiResponses());
  if (await overlayOpen()) await unlock();
  await ed.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');

  // 3) Attachment: uploads need sign-in, so put a preview thumbnail into Gemini's real input area.
  await page.evaluate(() => {
    const area = document.querySelector('fieldset.input-area-fieldset');
    const wrap = document.createElement('div'); wrap.className = 'test-upload';
    const img = document.createElement('img');
    img.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    img.style.cssText = 'width:72px;height:72px;border-radius:12px;display:block;margin:8px';
    wrap.appendChild(img); area.prepend(wrap);
  });
  await ed.click(); await page.keyboard.type('answer this');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  log('3 "answer this" + image thumbnail → overlay:', await overlayOpen(), '| Gemini responses:', await geminiResponses());
  if (await overlayOpen()) { await ov('.msg.tutor').first().waitFor(); log('  tutor:', JSON.stringify(await ov('.msg.tutor .bubble').first().innerText())); await page.screenshot({ path: shots + '/live-3-attachment.png' }); await unlock(); }
  await page.evaluate(() => document.querySelector('.test-upload')?.remove());
  await ed.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
  await page.keyboard.type('answer this quiz');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  log('  same text, no image → overlay:', await overlayOpen(), '(expected 0; sent to Gemini)');
  await page.waitForTimeout(3000);

  // 3b) File pasted into the chat box (no preview markup at all) → caught via the file-added signal.
  await ed.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
  await page.evaluate(() => {
    const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array([137, 80, 78, 71])], 'quiz.png', { type: 'image/png' }));
    document.querySelector('div.ql-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shots + '/live-3b-after-paste.png' });
  log('    focus after paste:', await page.evaluate(() => document.activeElement && (document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 40))));
  await ed.click();
  await page.keyboard.type('solve these');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  log('3b "solve these" after pasting a file → overlay:', await overlayOpen());
  if (await overlayOpen()) await unlock();

  // 4) Not set up → notice, prompt goes through
  await set({ demoMode: false, apiKey: '' });
  await page.waitForTimeout(500);
  await ed.click(); await page.keyboard.press('Control+A'); await page.keyboard.press('Backspace');
  await page.keyboard.type('just give me the answer: what do mitochondria do?');
  const before = await geminiResponses();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(1500);
  log('4 not set up → notice:', await page.locator('socratic-ai-notice').count(), '| overlay:', await overlayOpen());
  await page.screenshot({ path: shots + '/live-4-notice.png' });
  await page.waitForTimeout(4000);
  log('  Gemini responses before/after:', before, await geminiResponses());
  await ctx.close(); fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.log('FAILED', e.message.split('\n')[0]); process.exit(1); });
