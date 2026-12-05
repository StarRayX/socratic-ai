import test from 'node:test';
import assert from 'node:assert/strict';
import { sessionsToCsv, messagesToCsv, quizToCsv, sessionsToJson } from '../extension/lib/export.js';
import { validateQuiz, parseJson } from '../extension/lib/gemini.js';

const sessions = {
  a: {
    id: 'a', participantCode: 'P01', site: 'gemini', startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:05:00.000Z',
    status: 'completed', initialPrompt: 'GIVE ME THE EXACT ANSWER, "now"\nplease', detection: { intentScore: 6, matchedRules: ['give_answer', 'all_caps'], topics: ['cell'] },
    topic: 'Cell organelles', engine: 'gemini', model: 'gemini-3.8-flash', mastered: true, unlockMethod: 'quiz',
    transcript: [{ role: 'tutor', text: 'What do you know?', at: 't1' }, { role: 'student', text: 'It makes energy', at: 't2' }],
    quizAttempts: [{ submittedAt: 'x', correct: 1, total: 1, passed: true, responses: [2], questions: [{ question: 'Q?', choices: ['a', 'b', 'c', 'd'], answerIndex: 2 }] }],
  },
};

test('sessions CSV has header + one row, escapes quotes/newlines', () => {
  const csv = sessionsToCsv(sessions);
  const header = csv.split('\r\n')[0];
  assert.ok(header.startsWith('session_id,participant_code'));
  assert.ok(csv.includes('"GIVE ME THE EXACT ANSWER, ""now""\nplease"'));
  assert.ok(csv.includes(',300,completed,'));
  assert.ok(csv.includes(',TRUE,quiz,'));
  assert.ok(header.includes(',exit_choice,'));
});

test('messages and quiz CSV', () => {
  assert.equal(messagesToCsv(sessions).trim().split('\r\n').length, 3);
  assert.ok(quizToCsv(sessions).includes(',2,2,TRUE'));
});

test('JSON export round-trips', () => {
  const out = JSON.parse(sessionsToJson(sessions, { extensionVersion: '0.1.0' }));
  assert.equal(out.sessions.length, 1);
  assert.equal(out.extensionVersion, '0.1.0');
});

test('quiz validation drops malformed questions', () => {
  const qs = validateQuiz({ questions: [
    { question: 'ok', choices: ['1', '2', '3', '4'], answerIndex: 0, explanation: 'e' },
    { question: 'bad', choices: ['1', '2'], answerIndex: 0 },
    { question: 'bad idx', choices: ['1', '2', '3', '4'], answerIndex: 7 },
  ] }, 3);
  assert.equal(qs.length, 1);
  assert.throws(() => validateQuiz({ questions: [] }, 3));
});

test('parseJson tolerates code fences', () => {
  assert.deepEqual(parseJson('```json\n{"reply":"hi"}\n```'), { reply: 'hi' });
});

test('export zip is a valid archive with all files', async () => {
  const { makeZip } = await import('../extension/lib/zip.js');
  const { exportFiles } = await import('../extension/lib/export.js');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const zip = makeZip(exportFiles(sessions));
  const p = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-')), 'x.zip');
  fs.writeFileSync(p, zip);
  const out = execFileSync('unzip', ['-t', p]).toString();
  assert.match(out, /No errors detected/);
  for (const f of ['README.txt', 'sessions.json', 'sessions.csv', 'messages.csv', 'quiz.csv']) assert.match(out, new RegExp(f));
  const json = execFileSync('unzip', ['-p', p, 'sessions.json']).toString();
  assert.equal(JSON.parse(json).sessions.length, 1);
});
