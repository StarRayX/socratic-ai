// JSON / CSV export of the research dataset. Pure functions (testable in Node).

function csvCell(v) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function toCsv(header, rows) {
  return [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

function sorted(sessions) {
  return Object.values(sessions).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
}

export function sessionsToJson(sessions, meta = {}) {
  return JSON.stringify({ exportedAt: new Date().toISOString(), ...meta, sessions: sorted(sessions) }, null, 2);
}

/** One row per session — the main table for statistical analysis. */
export function sessionsToCsv(sessions) {
  const header = [
    'session_id', 'participant_code', 'site', 'started_at', 'ended_at', 'duration_sec', 'status',
    'initial_prompt', 'detected_topics', 'intent_score', 'matched_rules', 'tutor_topic',
    'student_turns', 'tutor_turns', 'quiz_attempts', 'final_quiz_score', 'final_quiz_total',
    'mastered', 'unlock_method', 'exit_choice', 'engine', 'model', 'transcript',
  ];
  const rows = sorted(sessions).map(s => {
    const transcript = s.transcript || [];
    const attempts = (s.quizAttempts || []).filter(a => a.submittedAt);
    const last = attempts[attempts.length - 1];
    const dur = s.endedAt ? Math.round((new Date(s.endedAt) - new Date(s.startedAt)) / 1000) : '';
    return [
      s.id, s.participantCode, s.site, s.startedAt, s.endedAt || '', dur, s.status,
      s.initialPrompt, (s.detection?.topics || []).join('; '), s.detection?.intentScore,
      (s.detection?.matchedRules || []).join('; '), s.topic || '',
      transcript.filter(m => m.role === 'student').length, transcript.filter(m => m.role === 'tutor').length,
      attempts.length, last ? last.correct : '', last ? last.total : '',
      s.mastered ? 'TRUE' : 'FALSE', s.unlockMethod || '', s.exitChoice || '', s.engine, s.model,
      transcript.map(m => `[${m.role}] ${m.text}`).join('\n'),
    ];
  });
  return toCsv(header, rows);
}

/** One row per chat message — for transcript / discourse analysis. */
export function messagesToCsv(sessions) {
  const header = ['session_id', 'participant_code', 'index', 'at', 'role', 'text'];
  const rows = [];
  for (const s of sorted(sessions)) {
    (s.transcript || []).forEach((m, i) => rows.push([s.id, s.participantCode, i, m.at, m.role, m.text]));
  }
  return toCsv(header, rows);
}

/** One row per quiz question answered. */
export function quizToCsv(sessions) {
  const header = ['session_id', 'participant_code', 'attempt', 'question_index', 'question', 'choices', 'correct_index', 'response_index', 'is_correct'];
  const rows = [];
  for (const s of sorted(sessions)) {
    (s.quizAttempts || []).forEach((a, ai) => {
      (a.questions || []).forEach((q, qi) => {
        const r = a.responses ? a.responses[qi] : null;
        rows.push([s.id, s.participantCode, ai + 1, qi + 1, q.question, q.choices.join(' | '), q.answerIndex, r ?? '', r === q.answerIndex ? 'TRUE' : 'FALSE']);
      });
    });
  }
  return toCsv(header, rows);
}

const README = `SocraticAI research export
==========================

sessions.json   Everything, one object per session (prompt, detection, full transcript,
                every quiz attempt with questions/answers, mastery flag, timestamps).
sessions.csv    One row per session — start here for statistics.
messages.csv    One row per chat message — for transcript / discourse analysis.
quiz.csv        One row per quiz question answered.

Key columns
  mastered       TRUE when the student passed the exit quiz.
  unlock_method  quiz = passed the quiz; admin_pin = ended by a researcher.
  exit_choice    What the student chose to ask the AI next: original | check | example.
  intent_score   Strength of the "just give me the answer" signal that triggered the session.
`;

/** All export files, ready to be zipped. */
export function exportFiles(sessions, meta = {}) {
  return [
    { name: 'README.txt', data: README },
    { name: 'sessions.json', data: sessionsToJson(sessions, meta) },
    { name: 'sessions.csv', data: '﻿' + sessionsToCsv(sessions) },
    { name: 'messages.csv', data: '﻿' + messagesToCsv(sessions) },
    { name: 'quiz.csv', data: '﻿' + quizToCsv(sessions) },
  ];
}
