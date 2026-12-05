// Local-first session log store (chrome.storage.local only — nothing leaves the device).
//
// Session record:
// {
//   id, participantCode, site, host,
//   startedAt, endedAt,                 // ISO timestamps
//   status: 'in_progress' | 'completed',
//   initialPrompt,                      // (1) the prompt that was intercepted
//   detection: { intentScore, threshold, matchedRules, topics },
//   topic,                              // concept name reported by the tutor
//   transcript: [{ role: 'tutor'|'student', text, at }],          // (2)
//   quizAttempts: [{ startedAt, submittedAt, questions, responses, correct, total, passed }], // (3)
//   mastered: boolean,                  // (4) passed the exit quiz
//   unlockMethod: 'quiz' | 'admin_pin' | null,
//   exitChoice: 'original' | 'check' | 'example'  // follow-up picked on the success screen
//   engine: 'gemini' | 'demo', model
// }

let writeChain = Promise.resolve();
function serialize(fn) {
  const run = writeChain.then(fn, fn);
  writeChain = run.catch(() => {});
  return run;
}

export async function getAllSessions() {
  const { sessions } = await chrome.storage.local.get('sessions');
  return sessions || {};
}

export async function getSession(id) {
  return (await getAllSessions())[id] || null;
}

export function putSession(session) {
  return serialize(async () => {
    const sessions = await getAllSessions();
    sessions[session.id] = session;
    await chrome.storage.local.set({ sessions });
    return session;
  });
}

export function updateSession(id, mutate) {
  return serialize(async () => {
    const sessions = await getAllSessions();
    const s = sessions[id];
    if (!s) throw new Error('Session not found');
    mutate(s);
    await chrome.storage.local.set({ sessions });
    return s;
  });
}

export async function getActiveSessionId() {
  const { activeSessionId } = await chrome.storage.local.get('activeSessionId');
  return activeSessionId || null;
}

export function setActiveSessionId(id) {
  return chrome.storage.local.set({ activeSessionId: id || null });
}

export function clearAllSessions() {
  return serialize(async () => {
    const all = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(Object.keys(all).filter(k => k.startsWith('attachments:')));
    await chrome.storage.local.set({ sessions: {}, activeSessionId: null });
  });
}
