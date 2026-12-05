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
