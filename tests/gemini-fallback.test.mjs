// Regression tests for the AI check's backup model (Dec 2026: on signed-in Gemini a pasted quiz
// screenshot + "what may this one be then?" went through because gemini-3.8-flash answered 503
// "high demand" or nothing within the time limit, and nothing else was asked).
import test from 'node:test';
import assert from 'node:assert/strict';
import { hedge, classifyPrompt, FALLBACK_MODELS } from '../extension/lib/gemini.js';

const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); rej(signal.reason); });
});

test('hedge: a fast first model answers, the backup is never started', async () => {
  const started = [];
  const v = await hedge(['a', 'b'], async m => { started.push(m); await sleep(10); return m; }, { hedgeMs: 200 });
  assert.equal(v, 'a');
  assert.deepEqual(started, ['a']);
});

test('hedge: a failing first model hands over to the backup at once', async () => {
  const t0 = Date.now();
  const v = await hedge(['a', 'b'], async m => { if (m === 'a') throw new Error('503'); return m; }, { hedgeMs: 5000 });
  assert.equal(v, 'b');
  assert.ok(Date.now() - t0 < 1000, 'did not wait for hedgeMs');
});

test('hedge: a hanging first model is overtaken by the backup and then cancelled', async () => {
  let cancelled = false;
  const v = await hedge(['a', 'b'], async (m, signal) => {
    if (m === 'a') { signal.addEventListener('abort', () => { cancelled = true; }); await sleep(60000, signal); }
    return m;
  }, { hedgeMs: 50 });
  assert.equal(v, 'b');
  assert.ok(cancelled, 'slow request was aborted');
});

test('hedge: both fail → one error naming both models', async () => {
  await assert.rejects(hedge(['a', 'b'], async m => { throw new Error('down ' + m); }, { hedgeMs: 10 }), /a: down a · b: down b/);
});

test('hedge: the outer signal still stops everything', async () => {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(new Error('no reply within 10 s')), 30);
  await assert.rejects(hedge(['a', 'b'], (m, s) => sleep(60000, s), { signal: ctrl.signal, hedgeMs: 10 }), /no reply within 10 s/);
});

// classifyPrompt against a stubbed fetch: the configured model is overloaded.
test('classifyPrompt: 503 "high demand" on the check model → backup model gives the verdict, image included', async () => {
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const model = decodeURIComponent(String(url).match(/models\/([^:]+):/)[1]);
    const body = JSON.parse(init.body);
    seen.push({ model, images: body.contents[0].parts.filter(p => p.inlineData).length });
    if (model === 'gemini-3.8-flash') {
      return new Response(JSON.stringify({ error: { message: 'This model is currently experiencing high demand.' } }), { status: 503 });
    }
    const verdict = { biology: true, seeksAnswer: true, topic: 'cell organelles', reason: 'Quiz image, wants the answer' };
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(verdict) }] } }] }), { status: 200 });
  };
  try {
    const trace = [];
    const r = await classifyPrompt({ apiKey: 'k', model: 'gemini-3.8-flash', checkModel: '' }, 'what may this one be then?', [{ mimeType: 'image/jpeg', data: 'AAAA' }], undefined, trace);
    assert.equal(r.seeksAnswer, true);
    assert.equal(r.biology, true);
    assert.equal(r.model, FALLBACK_MODELS[0]);
    assert.deepEqual(seen.map(s => s.model), ['gemini-3.8-flash', FALLBACK_MODELS[0]]);
    assert.ok(seen.every(s => s.images === 1), 'both requests carried the image');
    assert.deepEqual(trace.map(a => a.status), [503, 200]);
  } finally {
    globalThis.fetch = realFetch;
  }
});
