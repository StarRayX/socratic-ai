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

function fill(s) {
  $('apiKey').value = s.apiKey;
  $('model').value = s.model;
  $('demoMode').checked = s.demoMode;
  $('site-gemini').checked = s.sites.gemini;
  $('site-chatgpt').checked = s.sites.chatgpt;
  $('site-claude').checked = s.sites.claude;
  $('biologyOnly').checked = s.biologyOnly;
  $('sensitivity').value = s.sensitivity;
  $('minExchanges').value = s.minExchanges;
  $('quizLength').value = String(s.quizLength);
  $('participantCode').value = s.participantCode;
  $('pin-state').textContent = s.adminPinHash ? 'A PIN is set. Type a new one to change it.' : 'No PIN set — anyone can change settings or unlock sessions.';
}

function updateTry() {
  const text = $('try').value;
  const out = $('try-result');
  if (!text.trim()) { out.textContent = ''; return; }
  const r = globalThis.SocraticDetector.analyze(text, { biologyOnly: $('biologyOnly').checked, sensitivity: $('sensitivity').value });
  out.innerHTML = '';
  const tag = Object.assign(document.createElement('span'), { className: 'tag ' + (r.intercept ? 'yes' : 'no'), textContent: r.intercept ? 'Intercepted' : 'Allowed' });
  const detail = document.createElement('span');
  detail.textContent = `intent ${r.intentScore}/${r.threshold}` +
    (r.matchedRules.length ? ` (${r.matchedRules.join(', ')})` : '') +
    ` · biology: ${r.isBiology ? r.topics.join(', ') : 'no'}`;
  out.append(tag, detail);
}

async function showForm() {
  $('gate').hidden = true;
  $('form').hidden = false;
  fill(await getSettings());
}

async function init() {
  const s = await getSettings();
  if (s.adminPinHash) {
    $('gate').hidden = false;
    const go = async () => {
      if (await checkPin($('gate-pin').value)) showForm();
      else $('gate-err').hidden = false;
    };
    $('gate-go').addEventListener('click', go);
    $('gate-pin').addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
    $('gate-pin').focus();
  } else {
    showForm();
  }

  $('toggle-key').addEventListener('click', () => {
    const k = $('apiKey');
    k.type = k.type === 'password' ? 'text' : 'password';
    $('toggle-key').textContent = k.type === 'password' ? 'Show' : 'Hide';
  });

  $('test').addEventListener('click', async () => {
    const out = $('test-result');
    const key = $('apiKey').value.trim();
    if (!key) { out.className = 'muted bad'; out.textContent = 'Enter an API key first.'; return; }
    out.className = 'muted'; out.textContent = 'Checking…';
    try {
      const models = await send('listModels', { apiKey: key });
      $('models').innerHTML = '';
      for (const m of models) $('models').appendChild(Object.assign(document.createElement('option'), { value: m }));
      const wanted = $('model').value.trim();
      const flash = models.filter(m => /flash/.test(m) && !/(image|tts|audio|live|embedding)/.test(m));
      if (models.includes(wanted)) {
        out.className = 'ok'; out.textContent = `Connected. "${wanted}" is available.`;
      } else {
        out.className = 'bad';
        out.textContent = `Connected, but "${wanted}" isn't available to this key. Try: ${flash.slice(0, 4).join(', ') || models.slice(0, 4).join(', ')}`;
      }
    } catch (err) {
      out.className = 'bad'; out.textContent = err.message;
    }
  });

  $('try').addEventListener('input', updateTry);
  $('biologyOnly').addEventListener('change', updateTry);
  $('sensitivity').addEventListener('change', updateTry);

  $('clear').addEventListener('click', async () => {
    if (!confirm('Delete ALL SocraticAI session logs from this browser? Export your data first. This cannot be undone.')) return;
    await clearAllSessions();
    $('saved').textContent = 'All session data deleted.';
  });

  $('form').addEventListener('submit', async e => {
    e.preventDefault();
    const patch = {
      apiKey: $('apiKey').value.trim(),
      model: $('model').value.trim() || 'gemini-3.8-flash',
      demoMode: $('demoMode').checked,
      sites: { gemini: $('site-gemini').checked, chatgpt: $('site-chatgpt').checked, claude: $('site-claude').checked },
      biologyOnly: $('biologyOnly').checked,
      sensitivity: $('sensitivity').value,
      minExchanges: Math.max(1, Math.min(10, parseInt($('minExchanges').value, 10) || 3)),
      quizLength: parseInt($('quizLength').value, 10) || 3,
      participantCode: $('participantCode').value.trim(),
    };
    const pin = $('newPin').value.trim();
    if (pin) {
      if (pin.length < 4) { $('saved').textContent = 'PIN must be at least 4 characters.'; return; }
      patch.adminPinHash = await hashPin(pin);
      $('newPin').value = '';
    }
    fill(await saveSettings(patch));
    $('saved').textContent = 'Saved ✓';
    setTimeout(() => { $('saved').textContent = ''; }, 2500);
  });
}

init();
