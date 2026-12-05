import { getSettings, saveSettings, hashPin, checkPin } from '../lib/settings.js';
import { clearAllSessions } from '../lib/store.js';

const $ = id => document.getElementById(id);

function send(type, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, payload }, res => {
      if (chrome.runtime.lastError) return reject(new Error(chrome.runtime.lastError.message));
      res?.ok ? resolve(res.data) : reject(new Error(res?.error || 'No response'));
    });
  });
}

let savedTimer;
function flash(text = 'Saved') {
  const el = $('saved');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => el.classList.remove('show'), 1600);
}

async function save(patch) {
  fill(await saveSettings(patch));
  flash();
}

function fill(s) {
  $('enabled').checked = s.enabled;
  $('site-gemini').checked = s.sites.gemini;
  $('site-chatgpt').checked = s.sites.chatgpt;
  $('site-claude').checked = s.sites.claude;
  $('biologyOnly').checked = s.biologyOnly;
  $('llmCheck').checked = s.llmCheck;
  $('sensitivity').value = s.sensitivity;
  if (document.activeElement !== $('apiKey')) $('apiKey').value = s.apiKey;
  if (document.activeElement !== $('model')) $('model').value = s.model;
  if (document.activeElement !== $('checkModel')) $('checkModel').value = s.checkModel || '';
  $('demoMode').checked = s.demoMode;
  $('minExchanges').value = String(s.minExchanges);
  $('quizLength').value = String(s.quizLength);
  if (document.activeElement !== $('participantCode')) $('participantCode').value = s.participantCode;
  $('pin-state').textContent = s.adminPinHash ? 'Set. Locks settings, export and pausing.' : 'Not set. Anyone can change settings.';
  $('set-pin').textContent = s.adminPinHash ? 'Change' : 'Set PIN';
}

function updateTry() {
  const text = $('try').value;
  const out = $('try-result');
  out.textContent = '';
  if (!text.trim()) return;
  const r = globalThis.SocraticDetector.analyze(text, { biologyOnly: $('biologyOnly').checked, sensitivity: $('sensitivity').value });
  const verdict = Object.assign(document.createElement('b'), {
    className: r.intercept ? 'yes' : 'no',
    textContent: r.intercept ? 'Would be intercepted' : 'Would be sent normally',
  });
  const why = r.intercept
    ? ` · topic: ${r.topics.join(', ')}`
    : !r.isBiology && $('biologyOnly').checked ? ' · not a Biology prompt' : ' · no shortcut request detected';
  out.append(verdict, why);
}

function wire() {
  const bool = (id, key) => $(id).addEventListener('change', e => save({ [key]: e.target.checked }));
  bool('enabled', 'enabled');
  bool('biologyOnly', 'biologyOnly');
  bool('demoMode', 'demoMode');
  bool('llmCheck', 'llmCheck');
  for (const k of ['gemini', 'chatgpt', 'claude']) {
    $('site-' + k).addEventListener('change', () => save({
      sites: { gemini: $('site-gemini').checked, chatgpt: $('site-chatgpt').checked, claude: $('site-claude').checked },
    }));
  }
  $('sensitivity').addEventListener('change', e => { save({ sensitivity: e.target.value }); updateTry(); });
  $('biologyOnly').addEventListener('change', updateTry);
  $('minExchanges').addEventListener('change', e => save({ minExchanges: parseInt(e.target.value, 10) }));
  $('quizLength').addEventListener('change', e => save({ quizLength: parseInt(e.target.value, 10) }));
  $('apiKey').addEventListener('change', e => save({ apiKey: e.target.value.trim() }));
  $('model').addEventListener('change', e => save({ model: e.target.value.trim() || 'gemini-3.8-flash' }));
  $('checkModel').addEventListener('change', e => save({ checkModel: e.target.value.trim() }));
  $('participantCode').addEventListener('change', e => save({ participantCode: e.target.value.trim() }));
  $('try').addEventListener('input', updateTry);

  $('test').addEventListener('click', async () => {
    const out = $('test-result');
    const key = $('apiKey').value.trim();
    out.className = '';
    if (!key) { out.className = 'bad'; out.textContent = 'Add an API key first.'; return; }
    out.textContent = 'Checking…';
    try {
      const models = await send('listModels', { apiKey: key });
      $('models').replaceChildren(...models.map(m => Object.assign(document.createElement('option'), { value: m })));
      const wanted = $('model').value.trim();
      const lite = models.find(m => /flash-lite/.test(m) && !/(image|tts|audio|live|preview)/.test(m));
      if (lite && !$('checkModel').value) $('checkModel').placeholder = `Same as Model (faster: ${lite})`;
      if (models.includes(wanted)) { out.className = 'ok'; out.textContent = 'Connected. Model available.'; }
      else {
        const flash = models.filter(m => /flash/.test(m) && !/(image|tts|audio|live|embedding)/.test(m));
        out.className = 'bad';
        out.textContent = `Not available. Try ${flash[0] || models[0] || 'another model'}.`;
      }
    } catch (err) {
      out.className = 'bad';
      out.textContent = /API key/i.test(err.message) ? 'That API key was rejected.' : 'Couldn’t connect. Check the key and internet.';
    }
  });

  $('set-pin').addEventListener('click', () => {
    $('set-pin').hidden = true;
    $('pin-form').hidden = false;
    $('newPin').focus();
  });
  $('pin-form').addEventListener('submit', async e => {
    e.preventDefault();
    const pin = $('newPin').value.trim();
    if (pin.length < 4) { $('pin-state').textContent = 'Use at least 4 digits.'; return; }
    await saveSettings({ adminPinHash: await hashPin(pin) });
    $('newPin').value = '';
    $('pin-form').hidden = true;
    $('set-pin').hidden = false;
    fill(await getSettings());
    flash('PIN saved');
  });

  $('clear').addEventListener('click', async () => {
    if (!confirm('Delete all SocraticAI session logs from this browser? Export your data first. This cannot be undone.')) return;
    await clearAllSessions();
    flash('Data deleted');
  });
}

async function renderChecks() {
  const { recentChecks = [] } = await chrome.storage.local.get('recentChecks');
  const box = $('checks');
  box.replaceChildren();
  if (!recentChecks.length) {
    box.append(Object.assign(document.createElement('p'), { className: 'check-empty', textContent: 'Nothing yet. Each prompt sent on a monitored site shows up here (without its text).' }));
    return;
  }
  const site = { gemini: 'Gemini', chatgpt: 'ChatGPT', claude: 'Claude', mock: 'Test page' };
  for (const c of recentChecks) {
    const row = document.createElement('div');
    row.className = 'check-row';
    const time = Object.assign(document.createElement('time'), { textContent: new Date(c.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) });
    const why = document.createElement('div');
    why.className = 'why';
    why.textContent = `${c.by}${c.reason ? ': ' + c.reason : ''}`;
    const meta = Object.assign(document.createElement('span'), {
      textContent: ` · ${site[c.site] || c.site} · attachment ${c.attachment ? 'yes' : 'no'}` +
        (c.images != null ? ` (${c.images} image${c.images === 1 ? '' : 's'} checked)` : '') +
        (c.aiMs != null ? ` · check ${c.aiMs} ms, waited ${c.waitedMs} ms` : ''),
    });
    why.append(meta);
    const verdict = Object.assign(document.createElement('b'), { className: c.decision, textContent: c.decision === 'intercepted' ? 'Caught' : 'Allowed' });
    row.append(time, why, verdict);
    box.append(row);
  }
}

async function showForm() {
  $('gate').hidden = true;
  $('form').hidden = false;
  fill(await getSettings());
  renderChecks();
  chrome.storage.onChanged.addListener(ch => { if (ch.recentChecks) renderChecks(); });
}

async function init() {
  $('foot').textContent = `Version ${chrome.runtime.getManifest().version} · Chat logs are stored only in this browser.`;
  wire();
  const s = await getSettings();
  if (!s.adminPinHash) return showForm();
  $('gate').hidden = false;
  $('gate-pin').focus();
  $('gate-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (await checkPin($('gate-pin').value)) showForm();
    else { $('gate-err').hidden = false; $('gate-pin').select(); }
  });
}

init();
