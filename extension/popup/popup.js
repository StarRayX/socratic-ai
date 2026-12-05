import { getSettings, saveSettings, checkPin } from '../lib/settings.js';
import { getAllSessions } from '../lib/store.js';
import { sessionsToJson, sessionsToCsv, messagesToCsv, quizToCsv } from '../lib/export.js';

const $ = id => document.getElementById(id);

function download(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');

async function init() {
  const settings = await getSettings();
  const sessions = await getAllSessions();
  const list = Object.values(sessions);
  const done = list.filter(s => s.status === 'completed');
  const mastered = list.filter(s => s.mastered).length;

  $('version').textContent = 'v' + chrome.runtime.getManifest().version;
  $('enabled').checked = settings.enabled;
  $('stat-sessions').textContent = list.length;
  $('stat-mastered').textContent = mastered;
  $('stat-rate').textContent = done.length ? Math.round((mastered / done.length) * 100) + '%' : '–';

  const status = $('status');
  if (!settings.apiKey && !settings.demoMode) {
    status.className = 'status show warn';
    status.innerHTML = 'No Gemini API key set — SocraticAI is inactive. <a href="#" data-options>Open settings</a>';
  } else if (settings.demoMode) {
    status.className = 'status show warn';
    status.textContent = 'Demo mode is on: scripted tutor, no AI calls.';
  } else if (settings.enabled) {
    status.className = 'status show ok';
    status.textContent = 'Active on ' + Object.entries(settings.sites).filter(([, v]) => v).map(([k]) => ({ gemini: 'Gemini', chatgpt: 'ChatGPT', claude: 'Claude' }[k])).join(', ') + '.';
  }

  if (settings.adminPinHash) {
    $('pin-gate').hidden = false;
    $('export-actions').hidden = true;
  }

  $('enabled').addEventListener('change', async e => {
    if (settings.adminPinHash && !e.target.checked && $('export-actions').hidden) {
      // Students cannot switch it off without the PIN.
      e.target.checked = true;
      $('pin').focus();
      $('pin-err').hidden = false;
      $('pin-err').textContent = 'Enter the researcher PIN first';
      return;
    }
    await saveSettings({ enabled: e.target.checked });
  });

  const unlock = async () => {
    if (await checkPin($('pin').value)) {
      $('pin-gate').hidden = true;
      $('export-actions').hidden = false;
    } else {
      $('pin-err').textContent = 'Incorrect PIN';
      $('pin-err').hidden = false;
    }
  };
  $('pin-go').addEventListener('click', unlock);
  $('pin').addEventListener('keydown', e => { if (e.key === 'Enter') unlock(); });

  const fresh = async () => getAllSessions();
  $('export-json').addEventListener('click', async () => download(`socraticai-${stamp()}.json`, sessionsToJson(await fresh(), { extensionVersion: chrome.runtime.getManifest().version }), 'application/json'));
  $('export-csv').addEventListener('click', async () => download(`socraticai-sessions-${stamp()}.csv`, '﻿' + sessionsToCsv(await fresh()), 'text/csv'));
  $('export-msgs').addEventListener('click', async () => download(`socraticai-messages-${stamp()}.csv`, '﻿' + messagesToCsv(await fresh()), 'text/csv'));
  $('export-quiz').addEventListener('click', async () => download(`socraticai-quiz-${stamp()}.csv`, '﻿' + quizToCsv(await fresh()), 'text/csv'));

  document.addEventListener('click', e => {
    if (e.target.id === 'open-options' || e.target.hasAttribute('data-options')) {
      e.preventDefault();
      chrome.runtime.openOptionsPage();
    }
  });
}

init();
