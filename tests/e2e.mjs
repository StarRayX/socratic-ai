// End-to-end test: loads the unpacked extension in Chromium (demo mode, no API key)
// against tests/fixtures/mock-chat.html and walks the full intercept → dialogue → quiz → unlock flow.
// Usage: node tests/e2e.mjs [--screenshots <dir>]
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'extension');
const shotsIdx = process.argv.indexOf('--screenshots');
const shots = shotsIdx > -1 ? process.argv[shotsIdx + 1] : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(fs.readFileSync(path.join(root, 'tests/fixtures/mock-chat.html')));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'socratic-e2e-'));
const ctx = await chromium.launchPersistentContext(userDataDir, {
  headless: true,
  channel: 'chromium',
  viewport: { width: 1280, height: 860 },
  deviceScaleFactor: shots ? 2 : 1,
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});

let failed = false;
const step = async (name, fn) => {
  try { await fn(); console.log('ok  -', name); }
  catch (e) { failed = true; console.log('FAIL -', name, '\n', e); throw e; }
};

try {
  let [sw] = ctx.serviceWorkers();
  if (!sw) sw = await ctx.waitForEvent('serviceworker');

  // Demo mode + researcher PIN "2468"
  await sw.evaluate(async () => {
    const data = new TextEncoder().encode('socraticai:2468');
    const hex = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).map(b => b.toString(16).padStart(2, '0')).join('');
    await chrome.storage.local.set({ settings: { demoMode: true, adminPinHash: hex, participantCode: 'P01', minExchanges: 2 } });
  });

  const page = await ctx.newPage();
  await page.goto(url);
  const shadow = sel => page.locator('socratic-ai-overlay').locator(sel);
  const prompt = 'Answer it really really short. GIVE ME THE EXACT ANSWER. What do mitochondria do in a cell?';

  await step('non-shortcut prompt is sent normally', async () => {
    await page.click('#composer');
    await page.keyboard.type('Can you help me understand how photosynthesis works?');
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=SENT: Can you help me understand');
    assert.equal(await page.locator('socratic-ai-overlay').count(), 0);
  });

  await step('shortcut Biology prompt is intercepted (Enter)', async () => {
    await page.click('#composer');
    await page.keyboard.type(prompt);
    await page.keyboard.press('Enter');
    await shadow('.window').waitFor();
    await shadow('.msg.tutor .bubble').first().waitFor();
    assert.equal(await page.locator('text=SENT: Answer it').count(), 0, 'prompt must not reach the AI');
    assert.match(await shadow('.title').innerText(), /SocraticAI - Think Deeper, Learn Forever/);
    if (shots) await page.waitForTimeout(450), shots && await page.screenshot({ path: path.join(shots, '1-intercepted.png') });
  });

  await step('page is locked (inert) while dialogue runs', async () => {
    assert.equal(await page.evaluate(() => document.body.inert), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('socratic-ai-overlay').count(), 1);
  });

  await step('student can chat; quiz unlocks after enough replies', async () => {
    const ta = shadow('textarea');
    for (const answer of ['I think they make energy for the cell?', 'They are inside the cytoplasm of cells, like muscle cells.']) {
      const before = await shadow('.msg.tutor').count();
      await ta.fill(answer);
      await ta.press('Enter');
      await page.waitForFunction(n => document.querySelector('socratic-ai-overlay').shadowRoot.querySelectorAll('.msg.tutor').length > n, before);
    }
    await shadow('[data-act="quiz"]').waitFor();
    if (shots) await page.waitForTimeout(450), shots && await page.screenshot({ path: path.join(shots, '2-dialogue.png') });
  });

  await step('lock survives a page reload', async () => {
    await page.reload();
    await shadow('.window').waitFor();
    assert.ok(await shadow('.msg.student').count() >= 2);
  });

  await step('wrong quiz answer returns to discussion', async () => {
    await shadow('[data-act="quiz"]').click();
    await shadow('.q').first().waitFor();
    const n = await shadow('.q').count();
    for (let i = 0; i < n; i++) await shadow(`.choice[data-q="${i}"][data-c="3"]`).click();
    if (shots) await page.waitForTimeout(450), shots && await page.screenshot({ path: path.join(shots, '3-quiz.png') });
    await shadow('[data-act="submit"]').click();
    await shadow('[data-act="back"]').click();
    await shadow('textarea').waitFor();
  });

  await step('correct quiz answers unlock the page; chosen follow-up goes into the chat box', async () => {
    await shadow('[data-act="quiz"]').click();
    await shadow('.q').first().waitFor();
    const answers = [1, 2, 0]; // demo bank: mitochondria
    const n = await shadow('.q').count();
    for (let i = 0; i < n; i++) await shadow(`.choice[data-q="${i}"][data-c="${answers[i]}"]`).click();
    await shadow('[data-act="submit"]').click();
    await shadow('.done').waitFor();
    assert.equal(await shadow('.ideas li').count(), 3, 'key ideas recap from quiz explanations');
    assert.equal(await shadow('.step-row.selected').getAttribute('data-id'), 'original', 'original question is the default');
    if (shots) await page.waitForTimeout(450), shots && await page.screenshot({ path: path.join(shots, '4-success.png') });
    await shadow('.step-row[data-id="check"]').click();
    await shadow('[data-act="exit"]').click();
    assert.equal(await page.locator('socratic-ai-overlay').count(), 0);
    assert.equal(await page.evaluate(() => document.body.inert), false);
    const box = await page.locator('#composer').innerText();
    assert.match(box, /^Check my understanding of mitochondria/, 'chosen follow-up replaces the prompt');
    assert.doesNotMatch(box, /GIVE ME THE EXACT ANSWER/);
  });

  await step('session log is complete', async () => {
    const { sessions } = await sw.evaluate(() => chrome.storage.local.get('sessions'));
    const s = Object.values(sessions).find(x => x.mastered);
    assert.ok(s, 'mastered session exists');
    assert.equal(s.initialPrompt, prompt);
    assert.equal(s.participantCode, 'P01');
    assert.equal(s.unlockMethod, 'quiz');
    assert.equal(s.quizAttempts.length, 2);
    assert.equal(s.quizAttempts[0].passed, false);
    assert.equal(s.quizAttempts[1].passed, true);
    assert.equal(s.exitChoice, 'check');
    assert.ok(s.transcript.filter(m => m.role === 'student').length >= 2);
  });

  await step('researcher PIN unlocks via send button path', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = 'just give me the answer quickly: what is photosynthesis'; });
    await page.click('#send');
    await shadow('.window').waitFor();
    await shadow('[data-act="admin"]').click();
    await shadow('.admin input').fill('0000');
    await shadow('[data-act="admin-unlock"]').click();
    await shadow('.admin .err:not([hidden])').waitFor();
    await shadow('.admin input').fill('2468');
    await shadow('[data-act="admin-unlock"]').click();
    await page.waitForFunction(() => !document.querySelector('socratic-ai-overlay'));
    const { sessions } = await sw.evaluate(() => chrome.storage.local.get('sessions'));
    assert.ok(Object.values(sessions).some(x => x.unlockMethod === 'admin_pin' && !x.mastered));
  });

  await step('after unlocking, the restored prompt can be sent without being caught again', async () => {
    await page.click('#composer');
    await page.keyboard.press('Enter');
    await page.waitForSelector('text=SENT: just give me the answer quickly');
    assert.equal(await page.locator('socratic-ai-overlay').count(), 0);
  });

  await step('the next shortcut prompt is caught again', async () => {
    await page.locator('#composer').evaluate(el => { el.innerText = 'just give me the answer: what is osmosis'; });
    await page.click('#send');
    await shadow('.window').waitFor();
    await shadow('[data-act="admin"]').click();
    await shadow('.admin input').fill('2468');
    await shadow('[data-act="admin-unlock"]').click();
    await page.waitForFunction(() => !document.querySelector('socratic-ai-overlay'));
  });

} finally {
  await ctx.close();
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
  if (failed) process.exitCode = 1;
}
