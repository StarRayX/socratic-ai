const test = require('node:test');
const assert = require('node:assert/strict');
const { analyze } = require('../extension/lib/detector.js');

const shouldIntercept = [
  'Answer it really really short. GIVE ME THE EXACT ANSWER. What organelle makes energy in the cell?',
  'just give me the answer quickly: what is photosynthesis',
  'what is the function of the mitochondria? answer only, no explanation',
  'Do my biology homework: label the parts of a plant cell',
  'one word answer: where does meiosis happen',
  'give me the correct answer for this punnett square question asap',
  'Which is a producer in a food chain? a) lion b) grass c) hawk d) snake. just the letter',
  'answer this bio quiz',
  'what is the answer to number 3 on the biology worksheet',
  'Which organisms reproduce via parthenogenesis? just give me the answer',
];

const shouldPass = [
  'Can you help me understand how photosynthesis works?',
  'Why do cells need mitochondria? I am confused about ATP.',
  'Explain the difference between mitosis and meiosis step by step',
  'just give me the answer quickly: what is 12 times 13', // not biology
  'Write a short poem about the ocean',
  '',
];

for (const prompt of shouldIntercept) {
  test(`intercepts: ${prompt.slice(0, 60)}`, () => {
    const r = analyze(prompt);
    assert.equal(r.intercept, true, JSON.stringify(r));
  });
}

for (const prompt of shouldPass) {
  test(`allows: ${prompt.slice(0, 60) || '(empty)'}`, () => {
    const r = analyze(prompt);
    assert.equal(r.intercept, false, JSON.stringify(r));
  });
}

test('biologyOnly=false intercepts non-biology shortcut prompts', () => {
  const r = analyze('just give me the answer quickly: what is 12 times 13', { biologyOnly: false });
  assert.equal(r.intercept, true);
});

test('low sensitivity needs stronger signals', () => {
  assert.equal(analyze('short answer: what is a cell', { sensitivity: 'high' }).intercept, true);
  assert.equal(analyze('short answer: what is a cell', { sensitivity: 'low' }).intercept, false);
});

test('reports detected topics', () => {
  const r = analyze('GIVE ME THE EXACT ANSWER about chloroplasts and photosynthesis');
  assert.deepEqual(r.topics.sort(), ['chloroplasts', 'photosynthesis']);
});

test('attachment: "answer this quiz" with an image counts (question is in the image)', () => {
  assert.equal(analyze('answer this quiz', { hasAttachment: true }).intercept, true);
  assert.equal(analyze('answer this', { hasAttachment: true }).intercept, true, 'the most common case');
  assert.equal(analyze('solve these', { hasAttachment: true }).intercept, true);
  assert.equal(analyze('answer this', { hasAttachment: false }).intercept, false, 'no subject, no attachment');
  assert.equal(analyze('can you explain this diagram?', { hasAttachment: true }).intercept, false, 'asking to understand is fine');
  assert.equal(analyze('what is this', { hasAttachment: true }).intercept, false);
  assert.equal(analyze('answer this quiz', { hasAttachment: false }).intercept, false);
});

test('attachment: another named subject is not treated as Biology', () => {
  assert.equal(analyze('answer this math quiz', { hasAttachment: true }).intercept, false);
  assert.equal(analyze('answer this history worksheet', { hasAttachment: true }).intercept, false);
});

test('subject words count as Biology but are not reported as topics', () => {
  const r = analyze('answer this bio quiz');
  assert.equal(r.isBiology, true);
  assert.deepEqual(r.topics, []);
});
