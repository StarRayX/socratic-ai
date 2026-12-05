// Captures every screen and state of the extension (demo mode) into docs/screens/.
// Usage: node tests/screens.mjs [outDir]
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extDir = path.join(root, 'extension');
const out = path.resolve(process.argv[2] || path.join(root, 'docs/screens'));
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(fs.readFileSync(path.join(root, 'tests/fixtures/mock-chat.html')));
}).listen(0);
const url = `http://localhost:${server.address().port}/`;

const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'socratic-screens-'));
const ctx = await chromium.launchPersistentContext(userDataDir, {
  headless: true, channel: 'chromium',
  viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2,
  args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
});
const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
const extId = new URL(sw.url()).host;

const PIN_HASH = await sw.evaluate(async () => {
  const d = new TextEncoder().encode('socraticai:2468');
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', d))).map(b => b.toString(16).padStart(2, '0')).join('');
});
const setSettings = patch => sw.evaluate(async p => {
  const { settings } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...(settings || {}), ...p } });
}, patch);
const resetData = () => sw.evaluate(() => chrome.storage.local.set({ sessions: {}, activeSessionId: null }));

let n = 0;
const list = [];
async function shot(page, name, caption, opts = {}) {
  await page.waitForTimeout(opts.settle ?? 450);
  const file = `${String(++n).padStart(2, '0')}-${name}.png`;
  await page.screenshot({ path: path.join(out, file), fullPage: !!opts.fullPage });
  list.push({ file, caption });
  console.log(file);
}

const PROMPT = 'Answer it really really short. GIVE ME THE EXACT ANSWER. What do mitochondria do in a cell?';
const ANSWERS = ['I think they make energy for the cell?', 'They are inside the cytoplasm of cells, like muscle cells.', 'Glucose and oxygen go in, and energy (ATP) comes out.'];

async function overlayFlow(page) {
  const sh = sel => page.locator('socratic-ai-overlay').locator(sel);
  const tutorCount = () => sh('.msg.tutor').count();

  await page.goto(url);
  await page.click('#composer');
  await page.keyboard.type(PROMPT);
  await shot(page, 'site-before', 'The student types a shortcut prompt on the AI site (mock page standing in for Gemini).');

  await setSettings({ demoDelayMs: 4000 });
  await page.keyboard.press('Enter');
  await sh('.status.thinking').waitFor();
  await shot(page, 'opening-thinking', 'Intercepted: the prompt is held back and SocraticAI reads the question.', { settle: 900 });
  await sh('.msg.tutor').first().waitFor({ timeout: 10000 });
  await setSettings({ demoDelayMs: 300 });
  await shot(page, 'first-question', 'The tutor opens with a question instead of an answer. Quiz is locked.');

  await sh('textarea').fill(ANSWERS[0]);
  await shot(page, 'typing', 'The student explains their thinking; the send button activates.');

  await setSettings({ demoDelayMs: 4000 });
  await sh('textarea').press('Enter');
  await sh('.status.thinking').waitFor();
  await shot(page, 'reply-thinking', 'Waiting for the tutor’s next question.', { settle: 900 });
  await page.waitForFunction(() => document.querySelector('socratic-ai-overlay').shadowRoot.querySelectorAll('.msg.tutor').length >= 2, null, { timeout: 10000 });
  await setSettings({ demoDelayMs: 300 });
  await shot(page, 'quiz-locked-progress', '“Quiz unlocks after 1 more answer”.');

  for (const a of ANSWERS.slice(1)) {
    const before = await tutorCount();
    await sh('textarea').fill(a);
    await sh('textarea').press('Enter');
    await page.waitForFunction(b => document.querySelector('socratic-ai-overlay').shadowRoot.querySelectorAll('.msg.tutor').length > b, before);
  }
  await sh('[data-act="quiz"]').waitFor();
  await shot(page, 'quiz-unlocked', 'Enough reasoning: “I’m ready for the quiz” appears in the toolbar.');

  await sh('[data-act="admin"]').click();
  await sh('.admin input').fill('12');
  await shot(page, 'researcher-pin', 'Researcher unlock (lock icon): ends the session with the PIN.');
  await sh('[data-act="admin-unlock"]').click();
  await sh('.admin .err:not([hidden])').waitFor();
  await shot(page, 'researcher-pin-wrong', 'Wrong PIN.');
  await sh('[data-act="admin-cancel"]').click();

  await setSettings({ demoDelayMs: 4000 });
  await sh('[data-act="quiz"]').click();
  await sh('.status.thinking').waitFor();
  await shot(page, 'quiz-preparing', 'The quiz is generated from the conversation.', { settle: 900 });
  await sh('.q').first().waitFor({ timeout: 10000 });
  await setSettings({ demoDelayMs: 300 });
  await shot(page, 'quiz', 'Exit quiz: 1–3 multiple-choice questions.');

  await sh('.choice[data-q="0"][data-c="1"]').click();
  await sh('.choice[data-q="1"][data-c="0"]').click();
  await sh('.choice[data-q="2"][data-c="0"]').click();
  await page.locator('socratic-ai-overlay').evaluate(h => { h.shadowRoot.querySelector('.body').scrollTop = 1e5; });
  await shot(page, 'quiz-answered', 'All answered: Submit enables.');

  await sh('[data-act="submit"]').click();
  await sh('[data-act="back"]').waitFor();
  await page.locator('socratic-ai-overlay').evaluate(h => { h.shadowRoot.querySelector('.body').scrollTop = 0; });
  await shot(page, 'quiz-failed', 'Not all correct: the wrong answer is marked, the right one stays hidden.');

  await sh('[data-act="back"]').click();
  await shot(page, 'back-to-discussion', 'Back to the dialogue; the tutor revisits the missed question.');

  await sh('[data-act="quiz"]').click();
  await sh('.q').first().waitFor();
  for (const [q, c] of [[0, 1], [1, 2], [2, 0]]) await sh(`.choice[data-q="${q}"][data-c="${c}"]`).click();
  await sh('[data-act="submit"]').click();
  await sh('.choice.correct').first().waitFor();
  await shot(page, 'quiz-passed', 'All correct: each answer shows its explanation.', { settle: 250 });
  await sh('.done').waitFor();
  await shot(page, 'success', 'Unlocked: recap of key ideas and a choice of what to ask next.');
  await sh('.step-row[data-id="check"]').click();
  await shot(page, 'success-choice', 'Choosing “Check my explanation”, pre-filled with the student’s own words.');
  await sh('[data-act="exit"]').click();
  await shot(page, 'site-after', 'Back on the site with the chosen prompt in the chat box, ready to edit or send.');
}

try {
  await setSettings({ demoMode: true, adminPinHash: PIN_HASH, participantCode: 'P07', minExchanges: 3, demoDelayMs: 300 });
  const page = await ctx.newPage();
  await overlayFlow(page);

  // Error state: real Gemini path with an invalid key.
  await setSettings({ demoMode: false, apiKey: 'invalid-key-for-screenshot' });
  await page.locator('#composer').evaluate(el => { el.innerText = 'just give me the answer quickly: what is photosynthesis'; });
  await page.click('#send');
  const sh = sel => page.locator('socratic-ai-overlay').locator(sel);
  await sh('.status.error').waitFor({ timeout: 30000 });
  await shot(page, 'error', 'API problem (here: an invalid key). The student can retry; a researcher can unlock.');
  await sh('[data-act="admin"]').click();
  await sh('.admin input').fill('2468');
  await sh('[data-act="admin-unlock"]').click();
  await page.waitForFunction(() => !document.querySelector('socratic-ai-overlay'));
  await setSettings({ demoMode: true, apiKey: '' });

  // Narrow window
  const small = await ctx.newPage();
  await small.setViewportSize({ width: 420, height: 820 });
  await small.goto(url);
  await small.click('#composer');
  await small.keyboard.type('just give me the answer: what is the function of chloroplasts? no explanation');
  await small.keyboard.press('Enter');
  const ssh = sel => small.locator('socratic-ai-overlay').locator(sel);
  await ssh('.msg.tutor').first().waitFor();
  await ssh('textarea').fill('They are green and in plant cells?');
  await ssh('textarea').press('Enter');
  await small.waitForFunction(() => document.querySelector('socratic-ai-overlay').shadowRoot.querySelectorAll('.msg.tutor').length >= 2);
  await shot(small, 'narrow-window', 'Narrow window (small laptop / split screen).');
  await ssh('[data-act="admin"]').click();
  await ssh('.admin input').fill('2468');
  await ssh('[data-act="admin-unlock"]').click();
  await small.close();

  // Extension popup
  const pop = await ctx.newPage();
  await pop.setViewportSize({ width: 300, height: 260 });
  await pop.goto(`chrome-extension://${extId}/popup/popup.html`);
  await shot(pop, 'popup', 'Extension menu: status and session count. This is all a student sees.');
  await pop.click('#export');
  await shot(pop, 'popup-export-pin', 'Export data asks for the researcher PIN, then downloads one .zip (JSON + CSVs).');
  await setSettings({ demoMode: false, apiKey: '' });
  await resetData();
  await pop.reload();
  await shot(pop, 'popup-not-set-up', 'Fresh install: not set up yet, one button to settings.');
  await setSettings({ demoMode: true });

  // Settings page
  const opt = await ctx.newPage();
  await opt.setViewportSize({ width: 900, height: 760 });
  await opt.goto(`chrome-extension://${extId}/options/options.html`);
  await shot(opt, 'settings-locked', 'Settings, locked behind the researcher PIN.');
  await opt.fill('#gate-pin', '2468');
  await opt.click('#gate-go');
  await opt.fill('#try', 'just give me the answer: what do mitochondria do?');
  await shot(opt, 'settings', 'Settings: grouped rows, changes save automatically.', { fullPage: true });

  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(list, null, 2));
} finally {
  await ctx.close();
  server.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
}
