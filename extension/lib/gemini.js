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

// Models that rejected a thinkingConfig: retried without it and remembered (per service-worker life).
const noThinkingConfig = new Set();

// thinking: 'minimal' | 'low' | undefined. Gemini 3 models take thinkingLevel; older models reject
// the field with a 400, in which case the call is retried once without it.
async function callGemini({ apiKey, model, systemPrompt, contents, signal, thinking, maxOutputTokens }) {
  if (!apiKey) throw new GeminiError('No Gemini API key is set. Ask your teacher or researcher to add one in the SocraticAI settings.', 0);
  const generationConfig = { responseMimeType: 'application/json' };
  if (maxOutputTokens) generationConfig.maxOutputTokens = maxOutputTokens;
  const useThinking = thinking && !noThinkingConfig.has(model);
  if (useThinking) generationConfig.thinkingConfig = { thinkingLevel: thinking };
  const res = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents, generationConfig }),
    signal,
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error?.message || ''; } catch { /* ignore */ }
    if (useThinking && res.status === 400 && /thinking/i.test(detail)) {
      noThinkingConfig.add(model);
      return callGemini({ apiKey, model, systemPrompt, contents, signal, maxOutputTokens });
    }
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

// images: [{ mimeType, data (base64) }] the student attached to the intercepted prompt.
const imageParts = images => (images || []).map(i => ({ inlineData: { mimeType: i.mimeType, data: i.data } }));

// transcript: [{role: 'student'|'tutor', text}]  →  Gemini contents (last turn must be user)
function toContents(initialPrompt, transcript, { hasAttachment = false, images = [] } = {}) {
  let note = '';
  if (images.length) note = '\nThey attached the image(s) below; the question they want answered is probably in it. Use it to guide them, but never give its answers.';
  else if (hasAttachment) note = '\nThey also attached a file that you cannot see. Start by asking them to type out the question (or the part they are stuck on) in their own words.';
  const contents = [{
    role: 'user',
    parts: [
      { text: `The student originally typed this into an AI chatbot:\n"""${initialPrompt}"""${note}\n\nBegin the Socratic dialogue. Do not answer it directly.` },
      ...imageParts(images),
    ],
  }];
  for (const m of transcript) {
    contents.push({ role: m.role === 'student' ? 'user' : 'model', parts: [{ text: m.text }] });
  }
  if (contents[contents.length - 1].role !== 'user') {
    contents.push({ role: 'user', parts: [{ text: '(The student is waiting for your next question.)' }] });
  }
  return contents;
}

export async function tutorTurn(settings, initialPrompt, transcript, attachments = {}) {
  const out = await callGemini({
    apiKey: settings.apiKey, model: settings.model,
    systemPrompt: TUTOR_SYSTEM_PROMPT,
    contents: toContents(initialPrompt, transcript, attachments),
    thinking: 'low',
  });
  return {
    reply: String(out.reply || '').trim() || 'What do you already know about this topic?',
    topic: String(out.topic || '').trim(),
    understanding: Math.max(0, Math.min(100, Number(out.understanding) || 0)),
    readyForQuiz: Boolean(out.readyForQuiz),
  };
}

export const CLASSIFIER_SYSTEM_PROMPT = `You screen prompts that a Junior High School student is about to send to an AI chatbot (Gemini, ChatGPT or Claude).
Decide two things:
- biology: is the request about Biology? Judge from the text AND any attached image (a photo or screenshot of a quiz, worksheet or textbook question counts).
- seeksAnswer: does the student want the AI to hand over answers or finished work instead of helping them understand? Yes for: "answer this", "solve these", "just the letter", "short answer only", "do my homework/worksheet/quiz", pasting or attaching a question with no request to understand it.
  IMPORTANT: if an attached image shows a quiz, test, worksheet or exam-style question (e.g. multiple choice, numbered questions, blanks), then ANY message that would be satisfied by giving that answer counts as seeksAnswer = true, however it is phrased: "what could this be?", "which one?", "thoughts?", "help", "is it B?", "??" or no text at all.
  No only when the student clearly asks to learn the concept rather than get the answer: "explain why…", "help me understand how…", "teach me…", "check my reasoning: I think … because …", or ordinary chat unrelated to a question.
Respond ONLY with JSON: {"biology": boolean, "seeksAnswer": boolean, "topic": string (2-5 words, empty if none), "reason": string (max 10 words)}`;

/** Asks Gemini whether a prompt is a Biology shortcut request. Reads attached images. */
export async function classifyPrompt(settings, text, images = [], signal) {
  const out = await callGemini({
    apiKey: settings.apiKey, model: settings.checkModel || settings.model,
    thinking: 'minimal', maxOutputTokens: 512,
    systemPrompt: CLASSIFIER_SYSTEM_PROMPT,
    contents: [{
      role: 'user',
      parts: [
        { text: `Prompt the student is about to send:\n"""${text}"""${images.length ? `\n(${images.length} attached image(s) below.)` : ''}` },
        ...imageParts(images),
      ],
    }],
    signal,
  });
  return {
    biology: Boolean(out.biology),
    seeksAnswer: Boolean(out.seeksAnswer),
    topic: String(out.topic || '').trim().slice(0, 60),
    reason: String(out.reason || '').trim().slice(0, 160),
  };
}

export async function generateQuiz(settings, initialPrompt, transcript, topic, count, images = []) {
  const convo = transcript.map(m => `${m.role === 'student' ? 'Student' : 'Tutor'}: ${m.text}`).join('\n');
  const out = await callGemini({
    apiKey: settings.apiKey, model: settings.model,
    systemPrompt: QUIZ_SYSTEM_PROMPT,
    contents: [{
      role: 'user',
      parts: [
        { text: `Topic: ${topic || 'see conversation'}\nOriginal question: ${initialPrompt}\n\nConversation:\n${convo}\n\nWrite exactly ${count} question(s).${images.length ? ' The attached image is the question the student wanted answered: test the same concept with NEW questions, do not reuse it.' : ''}` },
        ...imageParts(images),
      ],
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
