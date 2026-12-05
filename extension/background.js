// SocraticAI service worker: owns the Socratic engine, the session log and the lock state.
import { getSettings, checkPin } from './lib/settings.js';
import { getSession, putSession, updateSession, getActiveSessionId, setActiveSessionId } from './lib/store.js';
import { tutorTurn, generateQuiz, listModels, classifyPrompt } from './lib/gemini.js';
import { demoTutorTurn, demoQuiz } from './lib/demo.js';

const now = () => new Date().toISOString();
const newId = () => 's_' + Date.now().toString(36) + '_' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36);

// Strip answers before sending quiz questions to the page.
const publicQuiz = qs => qs.map(q => ({ question: q.question, choices: q.choices }));

// Session view the overlay needs to (re)render.
function publicSession(s, settings) {
  const pending = (s.quizAttempts || []).find(a => !a.submittedAt);
  const studentTurns = s.transcript.filter(m => m.role === 'student').length;
  return {
    id: s.id,
    status: s.status,
    initialPrompt: s.initialPrompt,
    topic: s.topic,
    transcript: s.transcript,
    readyForQuiz: s.readyForQuiz || studentTurns >= settings.minExchanges,
    minExchanges: settings.minExchanges,
    understanding: s.understanding || 0,
    quiz: pending ? publicQuiz(pending.questions) : null,
    mastered: s.mastered,
    demo: s.engine === 'demo',
  };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Images attached to an intercepted prompt: kept only while the session is open (for the tutor
// and quiz), never exported, deleted when the session ends.
const attKey = id => 'attachments:' + id;
async function getImages(id) { return (await chrome.storage.local.get(attKey(id)))[attKey(id)] || []; }
const dropImages = id => chrome.storage.local.remove(attKey(id));

async function runTutor(session, settings) {
  if (session.engine === 'demo') {
    await sleep(settings.demoDelayMs);
    return demoTutorTurn(session.initialPrompt, session.transcript, session.detection.topics, session.detection.hasAttachment);
  }
  return tutorTurn(settings, session.initialPrompt, session.transcript, {
    hasAttachment: session.detection.hasAttachment, images: await getImages(session.id),
  });
}

function applyTutor(s, out) {
  s.transcript.push({ role: 'tutor', text: out.reply, at: now() });
  if (out.topic) s.topic = out.topic;
  s.understanding = out.understanding;
  s.readyForQuiz = s.readyForQuiz || out.readyForQuiz;
}

const pendingTutor = new Map(); // sessionId -> in-flight tutorNext promise

const handlers = {
  async getConfig() {
    const s = await getSettings();
    return {
      enabled: s.enabled, sites: s.sites, biologyOnly: s.biologyOnly, sensitivity: s.sensitivity,
      hasPin: Boolean(s.adminPinHash), configured: Boolean(s.apiKey) || s.demoMode,
      aiCheck: s.llmCheck && !s.demoMode && Boolean(s.apiKey),
    };
  },

  async getActiveSession() {
    const id = await getActiveSessionId();
    if (!id) return null;
    const s = await getSession(id);
    if (!s || s.status !== 'in_progress') { await setActiveSessionId(null); return null; }
    return publicSession(s, await getSettings());
  },

  async startSession({ prompt, detection, site, host, images }) {
    const settings = await getSettings();
    // Only one locked session at a time; reuse it if one is already open.
    const existing = await handlers.getActiveSession();
    if (existing) return existing;

    const session = {
      id: newId(),
      participantCode: settings.participantCode || '',
      site, host,
      startedAt: now(), endedAt: null,
      status: 'in_progress',
      initialPrompt: prompt,
      detection: {
        intentScore: detection.intentScore, threshold: detection.threshold,
        matchedRules: detection.matchedRules, topics: detection.topics,
        hasAttachment: Boolean(detection.hasAttachment),
        aiCheck: detection.llm || null,   // Gemini's verdict when the AI check decided
      },
      topic: '',
      transcript: [],
      quizAttempts: [],
      mastered: false,
      unlockMethod: null,
      engine: settings.demoMode ? 'demo' : 'gemini',
      model: settings.demoMode ? 'demo' : settings.model,
    };
    await putSession(session);
    if (images?.length) await chrome.storage.local.set({ [attKey(session.id)]: images.slice(0, 3) });
    await setActiveSessionId(session.id);
    return publicSession(session, settings);
  },

  // Asks the tutor for the next message (used for the opening question and for retries).
  // Asks the tutor for its next message — only when the student is owed one. Several tabs can
  // resume the same locked session at once, so concurrent calls share one request and a call
  // made after the tutor already replied returns the session unchanged.
  tutorNext({ sessionId }) {
    if (!pendingTutor.has(sessionId)) {
      const run = (async () => {
        const settings = await getSettings();
        const s = await getSession(sessionId);
        const last = s.transcript[s.transcript.length - 1];
        if (last && last.role === 'tutor') return publicSession(s, settings);
        const out = await runTutor(s, settings);
        const updated = await updateSession(sessionId, x => applyTutor(x, out));
        return publicSession(updated, settings);
      })().finally(() => pendingTutor.delete(sessionId));
      pendingTutor.set(sessionId, run);
    }
    return pendingTutor.get(sessionId);
  },

  async studentMessage({ sessionId, text }) {
    const settings = await getSettings();
    const clean = String(text || '').trim().slice(0, 2000);
    if (!clean) throw new Error('Empty message');
    let s = await updateSession(sessionId, x => { x.transcript.push({ role: 'student', text: clean, at: now() }); });
    const out = await runTutor(s, settings);
    s = await updateSession(sessionId, x => applyTutor(x, out));
    return publicSession(s, settings);
  },

  async startQuiz({ sessionId }) {
    const settings = await getSettings();
    const s = await getSession(sessionId);
    const pending = s.quizAttempts.find(a => !a.submittedAt);
    if (pending) return publicSession(s, settings);
    const count = Math.max(1, Math.min(3, settings.quizLength));
    const questions = s.engine === 'demo'
      ? (await sleep(settings.demoDelayMs), demoQuiz(s.detection.topics, count))
      : await generateQuiz(settings, s.initialPrompt, s.transcript, s.topic, count, await getImages(sessionId));
    const updated = await updateSession(sessionId, x => {
      x.quizAttempts.push({ startedAt: now(), submittedAt: null, questions, responses: null, correct: 0, total: questions.length, passed: false });
    });
    return publicSession(updated, settings);
  },

  async submitQuiz({ sessionId, responses }) {
    const settings = await getSettings();
    let result;
    const s = await updateSession(sessionId, x => {
      const a = x.quizAttempts.find(q => !q.submittedAt);
      if (!a) throw new Error('No quiz in progress');
      a.responses = a.questions.map((_, i) => (Number.isInteger(responses?.[i]) ? responses[i] : null));
      a.correct = a.questions.reduce((n, q, i) => n + (a.responses[i] === q.answerIndex ? 1 : 0), 0);
      a.passed = a.correct === a.total;
      a.submittedAt = now();
      result = {
        passed: a.passed, correct: a.correct, total: a.total,
        feedback: a.questions.map((q, i) => ({ correct: a.responses[i] === q.answerIndex, answerIndex: q.answerIndex, explanation: q.explanation })),
      };
      if (a.passed) {
        x.mastered = true; x.unlockMethod = 'quiz'; x.status = 'completed'; x.endedAt = now();
      } else {
        // Back to dialogue: the tutor revisits the missed ideas.
        const missed = a.questions.filter((q, i) => a.responses[i] !== q.answerIndex).map(q => q.question);
        x.transcript.push({ role: 'tutor', text: `Not quite yet — let's look again at: "${missed[0]}". What part of that question felt tricky?`, at: now() });
      }
    });
    if (result.passed) { await setActiveSessionId(null); await dropImages(sessionId); }
    return { ...result, session: publicSession(s, settings) };
  },

  async adminUnlock({ sessionId, pin }) {
    if (!(await checkPin(pin))) return { ok: false };
    await updateSession(sessionId, x => {
      x.status = 'completed'; x.unlockMethod = 'admin_pin'; x.endedAt = now();
    });
    await setActiveSessionId(null);
    await dropImages(sessionId);
    return { ok: true };
  },

  // Which follow-up the student chose on the success screen (research data).
  async recordExit({ sessionId, choice }) {
    await updateSession(sessionId, x => { x.exitChoice = String(choice || '').slice(0, 20); });
    return { ok: true };
  },

  // AI check: does this prompt (and its images) count as a Biology shortcut request?
  async classify({ text, images }) {
    const settings = await getSettings();
    if (!settings.llmCheck || settings.demoMode || !settings.apiKey) return null;
    const ctrl = new AbortController();
    const model = settings.checkModel || settings.model;
    const timer = setTimeout(() => ctrl.abort(new Error(`no reply from ${model} within 10 s`)), 10000); // early checks run while typing; a send waits at most 3.5 s (9 s with an image)
    const started = Date.now();
    const trace = [];
    // e.g. "gemini-3.8-flash 503 in 310 ms (minimal), gemini-flash-lite-latest 200 in 1450 ms (minimal)"
    const describeTrace = () => trace.map(a => `${a.model} ${a.status || 'no reply'} in ${a.ms} ms (${a.thinking}${a.thoughtTokens ? `, ${a.thoughtTokens} thought tokens` : ''})`).join(', ') || `${model}: not sent`;
    try {
      const r = await classifyPrompt(settings, String(text || '').slice(0, 4000), (images || []).slice(0, 3), ctrl.signal, trace);
      console.info('[SocraticAI] AI check · ' + describeTrace());
      return { ...r, intercept: r.seeksAnswer && (r.biology || !settings.biologyOnly), ms: Date.now() - started, trace: describeTrace() };
    } catch (err) {
      const msg = `${err?.message || err} · ${describeTrace()}`;
      console.warn('[SocraticAI] AI check failed · ' + msg);
      throw new Error(msg);
    } finally {
      clearTimeout(timer);
    }
  },

  // Diagnostics for settings → Recent checks. No prompt text is stored.
  async logCheck(entry) {
    const { recentChecks = [] } = await chrome.storage.local.get('recentChecks');
    recentChecks.unshift({ at: now(), ...entry });
    await chrome.storage.local.set({ recentChecks: recentChecks.slice(0, 15) });
    return true;
  },

  async listModels({ apiKey }) {
    return listModels(apiKey);
  },
};

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  const fn = handlers[msg?.type];
  if (!fn) return false;
  fn(msg.payload || {})
    .then(data => sendResponse({ ok: true, data }))
    .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true; // async response
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === 'install') chrome.runtime.openOptionsPage();
});
