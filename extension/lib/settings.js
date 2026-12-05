// Shared settings helpers (ES module — used by background, popup and options).

export const DEFAULT_SETTINGS = {
  enabled: true,
  apiKey: '',
  model: 'gemini-3.8-flash',
  demoMode: false,          // scripted tutor, no API calls — for previewing the UI
  demoDelayMs: 700,         // demo mode only: simulated thinking time
  biologyOnly: true,
  llmCheck: true,
  checkModel: '',           // model for the AI check; empty = same as model (a flash-lite model is faster)           // ask Gemini about unclear prompts (reads attached images)
  sensitivity: 'medium',    // low | medium | high
  sites: { gemini: true, chatgpt: true, claude: true },
  quizLength: 3,            // 1–3 questions
  minExchanges: 3,          // student turns before "I'm ready for the quiz" unlocks
  adminPinHash: '',         // SHA-256 of the researcher PIN; empty = no PIN set
  participantCode: '',      // anonymous student code for the research dataset
};

export async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}), sites: { ...DEFAULT_SETTINGS.sites, ...(settings?.sites || {}) } };
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ settings: next });
  return next;
}

export async function hashPin(pin) {
  const data = new TextEncoder().encode('socraticai:' + String(pin));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

export async function checkPin(pin) {
  const { adminPinHash } = await getSettings();
  if (!adminPinHash) return true;
  return (await hashPin(pin)) === adminPinHash;
}
