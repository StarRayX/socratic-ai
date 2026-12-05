// Demo mode: a scripted, offline stand-in for Gemini so the UI and data
// pipeline can be previewed without an API key. Not used in the real study.

const QUESTION_LADDER = [
  t => `Before I help, tell me: what do you already know about ${t}? Even a guess is fine.`,
  t => `Good start. Where in a living thing do you think ${t} happens, and why there?`,
  t => `Think about what goes in and what comes out. What does ${t} need, and what does it produce?`,
  t => `Nice. Now try explaining ${t} in one or two sentences, as if teaching a classmate.`,
];

const QUIZ_BANK = {
  photosynthesis: [
    { question: 'Which part of a plant cell carries out photosynthesis?', choices: ['Mitochondrion', 'Chloroplast', 'Nucleus', 'Cell wall'], answerIndex: 1, explanation: 'Chloroplasts contain chlorophyll, which captures light energy.' },
    { question: 'Which gas do plants take in for photosynthesis?', choices: ['Oxygen', 'Nitrogen', 'Carbon dioxide', 'Hydrogen'], answerIndex: 2, explanation: 'Carbon dioxide and water are turned into glucose using light energy.' },
    { question: 'What is a main product of photosynthesis?', choices: ['Glucose', 'Protein', 'Carbon dioxide', 'Salt'], answerIndex: 0, explanation: 'Plants make glucose (and release oxygen).' },
  ],
  mitochondria: [
    { question: 'What is the main job of mitochondria?', choices: ['Store DNA', 'Release energy from food', 'Make proteins', 'Control what enters the cell'], answerIndex: 1, explanation: 'Mitochondria carry out cellular respiration, releasing energy as ATP.' },
    { question: 'Which cells would need MORE mitochondria?', choices: ['Skin cells', 'Fat cells', 'Muscle cells', 'Red blood cells'], answerIndex: 2, explanation: 'Muscle cells use lots of energy, so they need many mitochondria.' },
    { question: 'Which substance is broken down in cellular respiration?', choices: ['Glucose', 'Chlorophyll', 'Cellulose', 'DNA'], answerIndex: 0, explanation: 'Glucose reacts with oxygen to release energy.' },
  ],
  generic: [
    { question: 'What is the basic unit of life?', choices: ['Atom', 'Cell', 'Tissue', 'Organ'], answerIndex: 1, explanation: 'All living things are made of one or more cells.' },
    { question: 'Which organelle controls the activities of the cell?', choices: ['Nucleus', 'Vacuole', 'Ribosome', 'Cell membrane'], answerIndex: 0, explanation: 'The nucleus contains DNA, which directs the cell.' },
    { question: 'Which structure is found in plant cells but NOT animal cells?', choices: ['Cell membrane', 'Mitochondria', 'Cell wall', 'Cytoplasm'], answerIndex: 2, explanation: 'Plant cells have a rigid cellulose cell wall.' },
  ],
};

function pickTopic(topics) {
  const t = (topics || [])[0];
  return t || 'this Biology idea';
}

export function demoTutorTurn(initialPrompt, transcript, topics, hasAttachment) {
  const topic = pickTopic(topics);
  const studentTurns = transcript.filter(m => m.role === 'student').length;
  if (hasAttachment && studentTurns === 0) {
    return { reply: "I can't see your attachment. Type out the question you're stuck on, in your own words. What is it asking?", topic: '', understanding: 0, readyForQuiz: false };
  }
  const reply = QUESTION_LADDER[Math.min(studentTurns, QUESTION_LADDER.length - 1)](topic);
  return {
    reply: studentTurns >= QUESTION_LADDER.length ? `That explanation makes sense! You're ready to check your understanding — press "I'm ready for the quiz".` : reply,
    topic,
    understanding: Math.min(100, studentTurns * 30),
    readyForQuiz: studentTurns >= QUESTION_LADDER.length,
  };
}

export function demoQuiz(topics, count) {
  const joined = (topics || []).join(' ');
  const key = /photosynth|chloroplast|chlorophyll/.test(joined) ? 'photosynthesis'
    : /mitochondri|respiration|atp|glucose/.test(joined) ? 'mitochondria' : 'generic';
  return QUIZ_BANK[key].slice(0, count);
}
