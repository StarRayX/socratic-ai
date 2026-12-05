import { getSettings, checkPin } from '../lib/settings.js';
import { getAllSessions } from '../lib/store.js';
import { exportFiles } from '../lib/export.js';
import { makeZip } from '../lib/zip.js';

const $ = id => document.getElementById(id);
const SITE_NAMES = { gemini: 'Gemini', chatgpt: 'ChatGPT', claude: 'Claude' };

function download(filename, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/zip' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportZip() {
  const sessions = await getAllSessions();
  const version = chrome.runtime.getManifest().version;
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  download(`socraticai-export-${stamp}.zip`, makeZip(exportFiles(sessions, { extensionVersion: version })));
}

async function init() {
  const settings = await getSettings();
  const sessions = Object.values(await getAllSessions());
  const mastered = sessions.filter(s => s.mastered).length;
  const configured = Boolean(settings.apiKey) || settings.demoMode;

  // One status line: what SocraticAI is doing right now.
  const sites = Object.entries(settings.sites).filter(([, on]) => on).map(([k]) => SITE_NAMES[k]);
  let dot = '', text;
  if (!configured) text = 'Not set up yet';
  else if (!settings.enabled) text = 'Paused';
  else if (settings.demoMode) { dot = 'demo'; text = 'Demo mode · no AI calls'; }
  else if (!sites.length) text = 'No sites selected';
  else { dot = 'on'; text = 'Active on ' + sites.join(', '); }
  $('dot').className = 'dot ' + dot;
  $('status').textContent = text;

  $('summary').innerHTML = sessions.length
    ? `<b>${sessions.length}</b> ${sessions.length === 1 ? 'session' : 'sessions'} logged · <b>${mastered}</b> mastered`
    : 'No sessions logged yet.';
  $('foot').textContent = `Data stays on this device · v${chrome.runtime.getManifest().version}`;

  $('setup').hidden = configured;
  $('export').hidden = !sessions.length;

  $('export').addEventListener('click', () => {
    if (!settings.adminPinHash) return exportZip();
    $('export').hidden = true;
    $('pin-form').hidden = false;
    $('pin').focus();
  });
  $('pin-form').addEventListener('submit', async e => {
    e.preventDefault();
    if (await checkPin($('pin').value)) {
      $('pin-err').hidden = true;
      await exportZip();
      $('pin').value = '';
    } else {
      $('pin-err').hidden = false;
      $('pin').select();
    }
  });

  const openOptions = () => chrome.runtime.openOptionsPage();
  $('open-options').addEventListener('click', openOptions);
  $('setup').addEventListener('click', openOptions);
}

init();
