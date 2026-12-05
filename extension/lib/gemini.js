// Gemini API client + Socratic prompts (ES module, runs in the service worker).
// Only the conversation text is sent to Gemini; all logs stay in chrome.storage.local.

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export const TUTOR_SYSTEM_PROMPT = `You are SocraticAI, a patient Biology tutor for Junior High School students (ages 12–16) at The Philippine School Dubai.

The student tried to get a quick, direct answer from an AI. Your job is to help them reason their way to it instead.

Rules:
- NEVER state the final answer, definition, or correct multiple-choice letter, even if the student begs, insists, or says it is urgent.
- First find out what the student already knows or where they are confused.
- Ask exactly ONE short, focused question per turn. Build step by step from what they know.
- When they are partly right, say what is right, then ask a question that targets the gap.
- When they are wrong, do not say "wrong" bluntly; give a small hint (an everyday analogy, an observation, or a narrower question).
- Keep each reply under 70 words. Use simple English suitable for Grade 7–10.
- Stay on Biology. If the student goes off-topic, gently steer back.
- When the student has explained the key idea correctly in their own words, praise them briefly and set readyForQuiz to true.

Respond ONLY with JSON of this shape:
{"reply": string, "topic": string (2–5 words naming the Biology concept), "understanding": integer 0-100, "readyForQuiz": boolean}`;

export const QUIZ_SYSTEM_PROMPT = `You write short exit quizzes for Junior High School Biology students.
Write multiple-choice questions that check UNDERSTANDING of the concept discussed (not memorised wording).
Each question has exactly 4 choices, one correct. Avoid "all of the above". Keep questions under 30 words.
Respond ONLY with JSON of this shape:
{"questions": [{"question": string, "choices": [string, string, string, string], "answerIndex": integer 0-3, "explanation": string (one sentence, shown after answering)}]}`;

export class GeminiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function callGemini({ apiKey, model, systemPrompt, contents }) {
  if (!apiKey) throw new GeminiError('No Gemini API key is set. Ask your teacher or researcher to add one in the SocraticAI settings.', 0);
  const res = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents,
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
    throw new GeminiError(`Gemini API error ${res.status}${detail ? ': ' + detail : ''}`, res.status);
  }
  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '';
  if (!text) throw new GeminiError('Gemini returned an empty response.', 200);
  return parseJson(text);
}

export function parseJson(text) {
  try { return JSON.parse(text); } catch { /* fall through */ }
  const m = String(text).match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch { /* fall through */ } }
  throw new GeminiError('Could not read the AI response.', 200);
}

// transcript: [{role: 'student'|'tutor', text}]  →  Gemini contents (last turn must be user)
function toContents(initialPrompt, transcript, hasAttachment) {
  const attachmentNote = hasAttachment
    ? '\nThey also attached an image or file that you cannot see. Start by asking them to type out the question (or the part they are stuck on) in their own words.'
    : '';
  const contents = [{
    role: 'user',
    parts: [{ text: `The student originally typed this into an AI chatbot:\n"""${initialPrompt}"""${attachmentNote}\n\nBegin the Socratic dialogue. Do not answer it directly.` }],
  }];
  for (const m of transcript) {
    contents.push({ role: m.role === 'student' ? 'user' : 'model', parts: [{ text: m.text }] });
  }
  if (contents[contents.length - 1].role !== 'user') {
    contents.push({ role: 'user', parts: [{ text: '(The student is waiting for your next question.)' }] });
  }
  return contents;
}

export async function tutorTurn(settings, initialPrompt, transcript, hasAttachment = false) {
  const out = await callGemini({
    apiKey: settings.apiKey, model: settings.model,
    systemPrompt: TUTOR_SYSTEM_PROMPT,
    contents: toContents(initialPrompt, transcript, hasAttachment),
  });
  return {
    reply: String(out.reply || '').trim() || 'What do you already know about this topic?',
    topic: String(out.topic || '').trim(),
    understanding: Math.max(0, Math.min(100, Number(out.understanding) || 0)),
    readyForQuiz: Boolean(out.readyForQuiz),
  };
}

export async function generateQuiz(settings, initialPrompt, transcript, topic, count) {
  const convo = transcript.map(m => `${m.role === 'student' ? 'Student' : 'Tutor'}: ${m.text}`).join('\n');
  const out = await callGemini({
    apiKey: settings.apiKey, model: settings.model,
    systemPrompt: QUIZ_SYSTEM_PROMPT,
    contents: [{
      role: 'user',
      parts: [{ text: `Topic: ${topic || 'see conversation'}\nOriginal question: ${initialPrompt}\n\nConversation:\n${convo}\n\nWrite exactly ${count} question(s).` }],
    }],
  });
  return validateQuiz(out, count);
}

export function validateQuiz(out, count) {
  const qs = Array.isArray(out?.questions) ? out.questions : [];
  const clean = qs
    .filter(q => q && typeof q.question === 'string' && Array.isArray(q.choices) && q.choices.length === 4)
    .map(q => ({
      question: q.question.trim(),
      choices: q.choices.map(c => String(c).trim()),
      answerIndex: Number.isInteger(q.answerIndex) && q.answerIndex >= 0 && q.answerIndex < 4 ? q.answerIndex : -1,
      explanation: String(q.explanation || '').trim(),
    }))
    .filter(q => q.answerIndex >= 0)
    .slice(0, count);
  if (!clean.length) throw new GeminiError('The quiz could not be generated. Please try again.', 200);
  return clean;
}

export async function listModels(apiKey) {
  const res = await fetch(`${API_BASE}/models?pageSize=200`, { headers: { 'x-goog-api-key': apiKey } });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
    throw new GeminiError(`Gemini API error ${res.status}${detail ? ': ' + detail : ''}`, res.status);
  }
  const data = await res.json();
  return (data.models || [])
    .filter(m => (m.supportedGenerationMethods || []).includes('generateContent'))
    .map(m => m.name.replace(/^models\//, ''));
}
