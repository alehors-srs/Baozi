import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { RoundJob, CheckJob, AnalysisJob, MODEL, prepareDictionary, validCard, sealSession, openSession, generateRound, checkTranslation } from '../src/trainer.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const source = [
  ['我', 'wǒ', 'я'], ['你', 'nǐ', 'ты'], ['他', 'tā', 'он'],
  ['喝', 'hē', 'пить'], ['喜欢', 'xǐhuan', 'любить'], ['茶', 'chá', 'чай'], ['水', 'shuǐ', 'вода']
].map(([char, pinyin, translation]) => ({ char, pinyin, translation }));
const words = prepareDictionary(source);
const cards = [];
for (let subject = 0; subject < 3; subject++) {
  for (let verb = 3; verb < 5; verb++) {
    for (let noun = 5; noun < 7; noun++) {
      const tokens = [subject, verb, noun];
      cards.push({ ru: `${source[subject].translation} ${source[verb].translation} ${source[noun].translation}.`,
        zh: tokens.map(id => source[id].char).join('') + '。', tokens: tokens.map(id => 'w' + id), grammar: 'Подлежащее, сказуемое, дополнение.' });
    }
  }
}
cards.splice(10);
const env = { DEEPSEEK_API_KEY: 'test-secret-not-real', REQUEST_LIMITER: { limit: async () => ({ success: true }) },
  GENERATION_LIMITER: { limit: async () => ({ success: true }) } };
const signal = () => new AbortController().signal;
function response(value) { return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] }); }
function mockQueue(values) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    assert.equal(url, 'https://api.deepseek.com/chat/completions');
    const body = JSON.parse(options.body); calls.push(body);
    assert.equal(body.model, 'deepseek-flash');
    assert.equal(body.thinking.type, 'disabled');
    assert.equal(body.response_format.type, 'json_object');
    const value = values.shift();
    if (value === undefined) throw new Error('Unexpected upstream call');
    return value instanceof Response ? value : response(value);
  };
  return calls;
}
function api(path, body, origin = 'https://alehors-srs.github.io') {
  return new Request('https://test.workers.dev' + path, { method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' }, body: JSON.stringify(body) });
}
const session = () => ({ v: 1, site: 'baozi', exp: Date.now() + 600000, words, cards });
const verdict = () => ({ meaningCorrect: true, grammarCorrect: true, vocabularyAllowed: true,
  tokens: cards[0].tokens, outsideWords: [], feedback: 'Правильный перевод.' });
const audit = levels => ({ reviews: levels.map((level, index) => ({ index, valid: true, level, reason: 'Верно' })) });
function longer(card, length) {
  const tokens = Array.from({ length }, (_, index) => card.tokens[index % card.tokens.length]);
  const zh = tokens.map(id => words.find(word => word.id === id).char).join('');
  return { ...card, tokens, zh };
}

test('whole dictionary entries only: known compound does not permit its individual characters', () => {
  const compoundWords = prepareDictionary([
    { char: '你好', pinyin: 'nǐhǎo', translation: 'привет' }, ...source.slice(3)
  ]);
  assert.equal(validCard({ ru: 'Привет, чай.', zh: '你茶', tokens: ['w0', 'w3'], grammar: 'Описание' }, compoundWords), false);
  assert.equal(validCard({ ...cards[0], zh: '我喝茶吗。' }, words), false);
  assert.equal(validCard({ ...cards[0], tokens: ['w0', 'w3', 'invented'] }, words), false);
  assert.equal(validCard({ ...cards[0], zh: '我 喝，茶！' }, words), true);
  assert.equal(validCard({ ...cards[0], zh: '我喝茶abc。' }, words), false);
});
test('dictionary validation rejects oversized and malformed data', () => {
  assert.throws(() => prepareDictionary([...source, { char: '新', pinyin: '', translation: '' }]), /словаре/);
  assert.throws(() => prepareDictionary([...source, { char: '电 脑', pinyin: '', translation: 'компьютер' }]), /пробелов/);
  assert.throws(() => prepareDictionary(Array(1001).fill(source[0])), /1000/);
  assert.equal(prepareDictionary([...source, source[0]]).length, source.length);
});
test('AES-GCM round cannot be read, altered, used by another site, or used after expiry', async () => {
  const payload = session();
  const token = await sealSession(payload, env.DEEPSEEK_API_KEY);
  assert.equal(token.includes('我'), false);
  assert.deepEqual(await openSession(token, env.DEEPSEEK_API_KEY, 'baozi'), payload);
  await assert.rejects(openSession(token, env.DEEPSEEK_API_KEY, 'chinese-quiz'), /недействителен/);
  await assert.rejects(openSession(token, 'different-secret', 'baozi'), /недействителен/);
  const [iv, ciphertext] = token.split('.');
  const tampered = iv + '.' + (ciphertext[0] === 'a' ? 'b' : 'a') + ciphertext.slice(1);
  await assert.rejects(openSession(tampered, env.DEEPSEEK_API_KEY, 'baozi'), /недействителен/);
  await assert.rejects(openSession(await sealSession({ ...payload, exp: 0 }, env.DEEPSEEK_API_KEY), env.DEEPSEEK_API_KEY, 'baozi'), /истёк/);
});
test('generation audits every card, returns ten exercises and fixes the model', async () => {
  const calls = mockQueue([{ cards }, { reviews: cards.map((_, index) => ({ index, valid: true, level: 'easy', reason: 'Верно' })) }, { cards: [] }]);
  assert.equal((await generateRound(words, env, signal())).length, 10);
  assert.equal(calls.length, 3);
  assert.deepEqual(JSON.parse(calls[0].messages[1].content).mix, { easy: 3, medium: 4, hard: 3 });
  assert.deepEqual(JSON.parse(calls[2].messages[1].content).mix, { easy: 0, medium: 4, hard: 3 });
  assert.equal(MODEL, 'deepseek-flash');
  assert.match(calls[1].messages[0].content, /artificial segmentation/);
  assert.match(calls[0].messages[0].content, /NO fixed grammar catalogue/);
});
test('unknown particle and duplicated prompts are removed before audit', async () => {
  const calls = mockQueue([{ cards: [{ ...cards[0], zh: cards[0].zh + '吗' }, cards[0], cards[0], ...cards.slice(1)] },
    { reviews: cards.map((_, index) => ({ index, valid: true, level: 'easy', reason: 'Верно' })) }, { cards: [] }]);
  const generated = await generateRound(words, env, signal());
  assert.equal(generated.length, 10);
  assert.equal(JSON.parse(calls[1].messages[1].content).cards.length, 10);
});
test('AI rejects an artificial compound even when low-level token matching passes', async () => {
  mockQueue(Array.from({ length: 3 }, () => [{ cards },
    { reviews: cards.map((_, index) => ({ index, valid: false, reason: 'Искусственное деление слова' })) }]).flat());
  await assert.rejects(generateRound(words, env, signal()), error => error.status === 422);
});
test('missing or duplicate audit approvals are never accepted; retries are bounded', async () => {
  const invalid = { reviews: [{ index: 0, valid: true, level: 'easy', reason: 'Верно' }, { index: 0, valid: true, level: 'easy', reason: 'Верно' }] };
  const calls = mockQueue([{ cards }, invalid, { cards }, invalid, { cards }, invalid]);
  await assert.rejects(generateRound(words, env, signal()), error => error.code === 'INSUFFICIENT_EXERCISES');
  assert.equal(calls.length, 6);
});
test('alternate valid translation and punctuation accepted by AI and whole-token validation', async () => {
  mockQueue([verdict()]);
  const checked = await checkTranslation(session(), 0, '我 喝，茶！', env, signal());
  assert.equal(checked.correct, true); assert.equal(checked.reference, cards[0].zh);
});
test('words outside dictionary are reported separately, even if meaning and grammar are correct', async () => {
  mockQueue([{ ...verdict(), vocabularyAllowed: false, outsideWords: ['咖啡'], tokens: ['w0', 'w3'] }]);
  const checked = await checkTranslation(session(), 0, '我喝咖啡', env, signal());
  assert.equal(checked.correct, false); assert.equal(checked.grammarCorrect, true);
  assert.deepEqual(checked.outsideWords, ['咖啡']);
});
test('contradictory vocabulary verdict is a retryable service failure', async () => {
  mockQueue([verdict()]);
  await assert.rejects(checkTranslation(session(), 0, '我喝茶吗', env, signal()), error => error.code === 'MODEL_FORMAT');
});
test('grammar errors produce an incorrect grade without requiring a grammar catalogue', async () => {
  mockQueue([{ ...verdict(), grammarCorrect: false, tokens: ['w3', 'w0', 'w5'], feedback: 'Поменяйте порядок слов.' }]);
  const checked = await checkTranslation(session(), 0, '喝我茶', env, signal());
  assert.equal(checked.correct, false); assert.equal(checked.vocabularyAllowed, true);
});
test('unavailable service, invalid JSON and truncated responses are not student mistakes', async () => {
  for (const value of [new Response('', { status: 402 }), new Response('', { status: 429 }),
    Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }),
    Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'broken' } }] }), response(null)]) {
    mockQueue([value]);
    await assert.rejects(checkTranslation(session(), 0, cards[0].zh, env, signal()), error => error.status >= 500);
  }
});
test('GET health, OPTIONS and bad origin do not call DeepSeek', async () => {
  const calls = mockQueue([]);
  const health = await worker.fetch(new Request('https://test.workers.dev/'), env);
  assert.equal((await health.json()).model, MODEL);
  const options = await worker.fetch(new Request('https://test.workers.dev/sentences/generate', { method: 'OPTIONS', headers: { Origin: 'https://alehors-srs.github.io' } }), env);
  assert.equal(options.status, 204);
  assert.equal(options.headers.get('Access-Control-Allow-Origin'), 'https://alehors-srs.github.io');
  assert.equal((await worker.fetch(api('/sentences/generate', {}, 'https://bad.test'), env)).status, 403);
  assert.equal(calls.length, 0);
});
test('unconfigured limiter fails closed and denied IP never calls model', async () => {
  const calls = mockQueue([]);
  assert.equal((await worker.fetch(api('/sentences/generate', { site: 'baozi', words: source }), { DEEPSEEK_API_KEY: 'x' })).status, 503);
  const limitedEnv = { ...env, REQUEST_LIMITER: { limit: async () => ({ success: false }) } };
  const response = await worker.fetch(api('/sentences/generate', { site: 'baozi', words: source }), limitedEnv);
  assert.equal(response.status, 429); assert.equal(response.headers.get('Retry-After'), '60');
  assert.equal(calls.length, 0);
});
test('API generation hides references; session cannot be supplied to other site', async () => {
  mockQueue([{ cards }, { reviews: cards.map((_, index) => ({ index, valid: true, level: 'easy', reason: 'Верно' })) }, { cards: [] }, verdict()]);
  const generated = await worker.fetch(api('/sentences/generate', { site: 'baozi', words: source }), env);
  assert.equal(generated.status, 200);
  const round = await generated.json();
  assert.deepEqual(Object.keys(round.cards[0]).sort(), ['id', 'ru']);
  const rejected = await worker.fetch(api('/sentences/check', { site: 'chinese-quiz', token: round.token, index: 0, answer: cards[0].zh }), env);
  assert.equal(rejected.status, 400);
  const checked = await worker.fetch(api('/sentences/check', { site: 'baozi', token: round.token, index: 0, answer: cards[0].zh }), env);
  assert.equal(checked.status, 200); assert.equal((await checked.json()).correct, true);
});
test('malformed, oversized and unknown-site requests never reach the model', async () => {
  const calls = mockQueue([]);
  assert.equal((await worker.fetch(api('/sentences/generate', { site: 'other', words: source }), env)).status, 400);
  assert.equal((await worker.fetch(api('/sentences/generate', { site: 'baozi', words: source, junk: 'x'.repeat(310000) }), env)).status, 413);
  assert.equal((await worker.fetch(api('/sentences/generate', null), env)).status, 400);
  assert.equal(calls.length, 0);
});

test('mixed round fills verified quotas and uses medium cards before surplus easy ones', async () => {
  const candidates = cards.map((card, index) => index < 3 ? card : longer(card, index < 7 ? 6 : 9));
  const levels = ['easy', 'easy', 'easy', 'medium', 'medium', 'medium', 'medium', 'hard', 'hard', 'hard'];
  const calls = mockQueue([{ cards: candidates }, audit(levels)]);
  assert.deepEqual((await generateRound(words, env, signal())).map(card => card.tokens.length), [3, 3, 3, 6, 6, 6, 6, 9, 9, 9]);
  assert.equal(calls.length, 2);

  // A long list rated medium cannot satisfy a hard quota, but can be used as a fallback.
  const fallbackCalls = mockQueue([{ cards: candidates }, audit(levels.map(level => level === 'hard' ? 'medium' : level)),
    { cards: [] }]);
  assert.equal((await generateRound(words, env, signal())).length, 10);
  assert.deepEqual(JSON.parse(fallbackCalls[2].messages[1].content).mix, { easy: 0, medium: 0, hard: 3 });
});

test('mixed hard quota still requires nine dictionary entries', async () => {
  const lengths = [3, 3, 3, 6, 6, 6, 6, 6, 8, 9];
  const candidates = cards.map((card, index) => longer(card, lengths[index]));
  const levels = ['easy', 'easy', 'easy', 'medium', 'medium', 'medium', 'medium', 'hard', 'hard', 'hard'];
  const calls = mockQueue([{ cards: candidates }, audit(levels), { cards: [] }]);

  const selected = await generateRound(words, env, signal());
  assert.equal(selected.length, 10);
  assert.match(calls[0].messages[0].content, /Hard: 6–12 entries when mode is single and difficulty is hard,\s+9–12 entries otherwise/);
  assert.deepEqual(JSON.parse(calls[2].messages[1].content).mix, { easy: 0, medium: 0, hard: 2 });
});

test('last attempt fills missing cards without a difficulty quota and still audits every candidate', async () => {
  const approve = cards => ({ reviews: cards.map((_, index) => ({ index, valid: true, level: 'easy', reason: 'Верно' })) });
  const first = cards.slice(0, 8);
  const final = cards.slice(8);
  const calls = mockQueue([{ cards: first }, approve(first), { cards: [] },
    { cards: [first[0], ...final] }, approve(final)]);
  const selected = await generateRound(words, env, signal());
  assert.equal(selected.length, 10);
  assert.equal(new Set(selected.map(card => card.zh)).size, 10);
  const mixed = JSON.parse(calls[0].messages[1].content);
  assert.equal(mixed.count, 13);
  const fill = JSON.parse(calls[3].messages[1].content);
  assert.equal(fill.mode, 'fill');
  assert.equal(fill.count, 7);
  assert.equal(fill.mix, undefined);
  assert.equal(fill.excluded.length, 8);
  assert.deepEqual(JSON.parse(calls[4].messages[1].content).cards, final);
});

test('background job starts without calling DeepSeek and survives repeated starts and polls', async () => {
  const instances = new Map();
  let generationLimits = 0;
  const jobEnv = { ...env, GENERATION_LIMITER: { limit: async () => {
    generationLimits++;
    return { success: true };
  } } };
  jobEnv.ROUND_JOBS = {
    idFromName: name => name,
    get(name) {
      if (!instances.has(name)) {
        const values = new Map();
        let alarm = null;
        const storage = {
          get: async key => values.get(key),
          put: async (key, value) => values.set(key, value),
          setAlarm: async time => { alarm = time; },
          transaction: callback => callback(storage)
        };
        const job = new RoundJob({ storage, blockConcurrencyWhile: callback => callback() }, jobEnv);
        instances.set(name, { job, alarm: () => alarm, fetch: (url, init) => job.fetch(new Request(url, init)) });
      }
      return instances.get(name);
    }
  };
  const jobId = crypto.randomUUID();
  const body = { site: 'baozi', jobId, words: source };
  const reviews = cards.map((_, index) => ({ index, valid: true, level: 'easy', reason: 'Верно' }));
  const calls = mockQueue([{ cards }, { reviews }, { cards: [] }]);
  const send = (path, data = body) => worker.fetch(api('/sentences/' + path, data), jobEnv);
  assert.equal((await send('start')).status, 202);
  assert.equal((await send('start')).status, 202);
  assert.equal((await send('status', { site: 'baozi', jobId })).status, 202);
  assert.equal((await send('status', { site: 'chinese-quiz', jobId })).status, 404);
  assert.equal(calls.length, 0);
  assert.equal(generationLimits, 1);
  const instance = instances.get('baozi:' + jobId);
  assert.ok(instance.alarm());
  await instance.job.alarm();
  const response = await send('status', { site: 'baozi', jobId });
  assert.equal(response.status, 200);
  const { status, round } = await response.json();
  assert.equal(status, 'done');
  assert.equal(round.cards.length, 10);
  assert.deepEqual(Object.keys(round.cards[0]).sort(), ['id', 'ru']);
  assert.equal((await send('start')).status, 200);
  assert.equal(calls.length, 3);
  assert.equal(generationLimits, 1);
});

function checkHarness() {
  return verdictHarness(CheckJob, 'CHECK_JOBS', '/sentences/check/');
}

function verdictHarness(Job, binding, path, overrides = {}) {
  const instances = new Map();
  const jobEnv = { ...env, ...overrides };
  jobEnv[binding] = {
    idFromName: name => name,
    get(name) {
      if (!instances.has(name)) {
        const values = new Map();
        let alarm = null, lock = Promise.resolve(), rejectResult = false;
        const storage = {
          get: async key => structuredClone(values.get(key)),
          put: async (key, value) => {
            if (rejectResult && value.status === 'done') throw new Error('storage interrupted');
            values.set(key, structuredClone(value));
          },
          setAlarm: async time => { alarm = time; },
          deleteAll: async () => { values.clear(); alarm = null; },
          transaction: callback => callback(storage)
        };
        const ctx = { storage, blockConcurrencyWhile(callback) {
          const next = lock.then(callback); lock = next.catch(() => {}); return next;
        } };
        const item = { job: new Job(ctx, jobEnv), storage, alarm: () => alarm,
          interruptWrite: () => { rejectResult = true; },
          revive: () => { item.job = new Job(ctx, jobEnv); },
          fetch: (url, init) => item.job.fetch(new Request(url, init)) };
        instances.set(name, item);
      }
      return instances.get(name);
    }
  };
  return { instances, env: jobEnv, send: (route, body) => worker.fetch(api(path + route, body), jobEnv) };
}

for (const direction of ['ru-to-zh', 'zh-to-ru']) {
  for (const difficulty of ['mixed', 'easy', 'medium', 'hard']) {
    test(`both generation routes and all check routes accept a ${difficulty} round (${direction})`, async () => {
      const mixed = difficulty === 'mixed';
      const size = difficulty === 'hard' ? 5 : 10;
      const levels = mixed ? ['easy', 'easy', 'easy', 'medium', 'medium', 'medium', 'medium', 'hard', 'hard', 'hard']
        : Array(size).fill(difficulty);
      const lengths = { easy: 3, medium: 6, hard: 9 };
      const hardLengths = [6, 8, 9, 10, 12];
      const accepted = cards.slice(0, size).map((card, index) =>
        longer(card, difficulty === 'hard' ? hardLengths[index] : lengths[levels[index]]));
      const candidates = difficulty === 'hard'
        ? [...accepted, longer(cards[5], 9), longer(cards[6], 5)]
        : accepted;
      if (difficulty === 'hard') levels.push('easy', 'hard');
      const last = accepted.at(-1);
      const toRussian = direction === 'zh-to-ru';
      const promptKey = toRussian ? 'zh' : 'ru';
      const answerKey = toRussian ? 'ru' : 'zh';
      const grading = toRussian ? { correct: true, feedback: 'Верно.' } : { ...verdict(), tokens: last.tokens };
      const generation = [{ cards: candidates }, audit(levels)];
      const calls = mockQueue([...generation, ...generation, grading, grading]);
      const checks = checkHarness();
      const rounds = verdictHarness(RoundJob, 'ROUND_JOBS', '/sentences/', checks.env);
      const job = { site: 'baozi', words: source, direction, difficulty, roundSize: size, jobId: crypto.randomUUID() };
      const prompts = accepted.map((card, id) => ({ id, [promptKey]: card[promptKey] }));

      const generated = await rounds.send('generate', job);
      assert.equal(generated.status, 200);
      const immediateRound = await generated.json();
      assert.deepEqual(immediateRound.cards, prompts);
      const { token } = immediateRound;
      const submission = { site: job.site, token, answer: last[answerKey], index: size - 1 };

      assert.equal((await rounds.send('start', job)).status, 202);
      assert.equal((await rounds.send('start', job)).status, 202);
      const conflict = { ...job, difficulty: mixed ? 'hard' : 'mixed', roundSize: mixed ? 5 : 10 };
      assert.equal((await rounds.send('start', conflict)).status, 409);
      const instance = rounds.instances.get('baozi:' + job.jobId);
      const stored = await instance.storage.get('job');
      assert.equal(stored.difficulty, difficulty);
      assert.equal(stored.roundSize, size);
      await instance.job.alarm();
      const status = await rounds.send('status', { site: job.site, jobId: job.jobId });
      assert.equal(status.status, 200);
      const { round } = await status.json();
      assert.deepEqual(round.cards, prompts);
      assert.deepEqual((await (await rounds.send('start', job)).json()).round, round);
      assert.equal((await rounds.send('start', conflict)).status, 409);

      const checked = await rounds.send('check', submission);
      assert.equal(checked.status, 200);
      const checkedVerdict = await checked.json();
      assert.equal(checkedVerdict.correct, true);
      assert.equal(checkedVerdict.reference, last[answerKey]);
      assert.equal((await rounds.send('check', { ...submission, index: size })).status, 400);
      const checkJob = { ...submission, token: round.token, checkId: crypto.randomUUID() };
      assert.equal((await checks.send('start', checkJob)).status, 202);
      await checks.instances.get('baozi:' + checkJob.checkId).job.alarm();
      assert.deepEqual(await (await checks.send('status', checkJob)).json(), { status: 'done', verdict: checkedVerdict });
      for (const route of ['start', 'status']) {
        assert.equal((await checks.send(route, { ...checkJob, index: size })).status, 400);
      }

      assert.equal(calls.length, 6);
      for (const call of [calls[0], calls[2]]) {
        const target = JSON.parse(call.messages[1].content);
        assert.equal(target.mode, mixed ? 'mixed' : 'single');
        assert.equal(target.count, size + 3);
        if (!mixed) assert.equal(target.difficulty, difficulty);
      }
    });
  }
}

test('single-level generation retries only the requested level and explains a shortage', async () => {
  const qualified = cards.slice(0, 4).map(card => longer(card, 9));
  const tooShort = longer(cards[4], 5);
  const easierGrammar = longer(cards[5], 8);
  const tooLong = longer(cards[6], 13);
  const calls = mockQueue([
    { cards: qualified }, audit(Array(4).fill('hard')),
    { cards: [qualified[0], tooShort, tooLong] }, audit(['hard']),
    { cards: [easierGrammar] }, audit(['medium'])
  ]);
  const result = await worker.fetch(api('/sentences/generate', { site: 'baozi', words: source, difficulty: 'hard' }), env);
  assert.equal(result.status, 422);
  const failure = await result.json();
  assert.equal(failure.code, 'INSUFFICIENT_EXERCISES');
  assert.match(failure.error, /Попробуйте ещё раз или выберите «Смешанный»/);
  assert.equal(calls.length, 6);
  assert.deepEqual(JSON.parse(calls[3].messages[1].content).cards, [tooShort]);
  assert.deepEqual([0, 2, 4].map(index => {
    const { mode, difficulty, count } = JSON.parse(calls[index].messages[1].content);
    return [mode, difficulty, count];
  }), [['single', 'hard', 8], ['single', 'hard', 4], ['single', 'hard', 4]]);
});

test('unknown difficulty never reaches the model or schedules a job', async () => {
  const calls = mockQueue([]);
  const rounds = verdictHarness(RoundJob, 'ROUND_JOBS', '/sentences/');
  for (const difficulty of [null, '', 'unknown', 'constructor', ['easy']]) {
    for (const route of ['start', 'generate']) {
      const result = await rounds.send(route, { site: 'baozi', jobId: crypto.randomUUID(), words: source, difficulty });
      assert.equal(result.status, 400);
      assert.equal((await result.json()).code, 'DIFFICULTY');
    }
  }
  assert.equal(calls.length, 0);
  assert.ok([...rounds.instances.values()].every(instance => !instance.alarm()));
});

test('a stored round job without difficulty resumes as mixed', async () => {
  const rounds = verdictHarness(RoundJob, 'ROUND_JOBS', '/sentences/');
  const job = { site: 'baozi', jobId: crypto.randomUUID(), words: source };
  const calls = mockQueue([{ cards }, audit(Array(10).fill('easy')), { cards: [] }]);
  assert.equal((await rounds.send('start', job)).status, 202);
  const instance = rounds.instances.get('baozi:' + job.jobId);
  const stored = await instance.storage.get('job');
  delete stored.difficulty;
  delete stored.roundSize;
  await instance.storage.put('job', stored);
  assert.equal((await rounds.send('start', { ...job, difficulty: 'mixed' })).status, 202);
  assert.equal((await rounds.send('start', { ...job, difficulty: 'hard' })).status, 409);
  await instance.job.alarm();
  const retried = await rounds.send('start', job);
  assert.equal(retried.status, 200);
  assert.equal((await retried.json()).round.cards.length, 10);
  assert.equal(calls.length, 3);
});

test('a legacy easy job keeps five cards and cannot be restarted at the new size', async () => {
  const calls = mockQueue([{ cards }, audit(Array(cards.length).fill('easy'))]);
  const rounds = verdictHarness(RoundJob, 'ROUND_JOBS', '/sentences/');
  const job = { site: 'chinese-quiz', jobId: crypto.randomUUID(), words: source, difficulty: 'easy' };
  assert.equal((await rounds.send('start', job)).status, 202);
  const instance = rounds.instances.get('chinese-quiz:' + job.jobId);
  const stored = await instance.storage.get('job');
  delete stored.roundSize;
  await instance.storage.put('job', stored);
  assert.equal((await rounds.send('start', { ...job, roundSize: 10 })).status, 409);
  assert.equal((await rounds.send('start', job)).status, 202);
  await instance.job.alarm();
  const response = await rounds.send('status', { site: job.site, jobId: job.jobId });
  assert.equal(response.status, 200);
  const { round } = await response.json();
  assert.equal(round.cards.length, 5);
  assert.equal((await openSession(round.token, env.DEEPSEEK_API_KEY, job.site)).cards.length, 5);
  assert.equal(JSON.parse(calls[0].messages[1].content).count, 8);
});

test('both generation routes reject a size that does not match the selected difficulty', async () => {
  const calls = mockQueue([]);
  const rounds = verdictHarness(RoundJob, 'ROUND_JOBS', '/sentences/');
  for (const [difficulty, roundSize] of [['easy', 5], ['medium', '10'], ['hard', 10], ['mixed', null]]) {
    for (const route of ['start', 'generate']) {
      const result = await rounds.send(route, { site: 'baozi', jobId: crypto.randomUUID(), words: source, difficulty, roundSize });
      assert.equal(result.status, 400);
      assert.equal((await result.json()).code, 'ROUND_SIZE');
    }
  }
  assert.equal(calls.length, 0);
  assert.ok([...rounds.instances.values()].every(instance => !instance.alarm()));
});

async function checkBody(overrides = {}) {
  return { site: 'baozi', token: await sealSession(session(), env.DEEPSEEK_API_KEY),
    checkId: crypto.randomUUID(), index: 0, answer: cards[0].zh, ...overrides };
}
test('Chinese prompts keep the Russian reference in the session until an asynchronous check', async () => {
  const tea = { zh: '我每天喝茶。', ru: 'Я каждый день пью чай.', tokens: ['w0', 'w7', 'w3', 'w5'], grammar: 'Наречие времени.' };
  const dictionary = [...source, { char: '每天', pinyin: 'měitiān', translation: 'каждый день' }];
  const pairs = [tea, ...cards.slice(1)];
  const reviews = pairs.map((_, index) => ({ index, valid: true, level: 'easy', reason: 'Верно' }));
  const checks = checkHarness();
  const rounds = verdictHarness(RoundJob, 'ROUND_JOBS', '/sentences/', checks.env);
  const jobId = crypto.randomUUID();
  const job = { site: 'baozi', jobId, words: dictionary, direction: 'zh-to-ru' };
  const accepted = { correct: true, feedback: 'Смысл сохранён.' };
  const rejected = { correct: false, feedback: 'В оригинале чай пьют каждый день.' };
  const calls = mockQueue([{ cards: pairs }, { reviews }, { cards: [] }, accepted, rejected]);

  assert.equal((await rounds.send('start', { ...job, direction: 'unsupported' })).status, 400);
  assert.equal((await rounds.send('start', job)).status, 202);
  assert.equal((await rounds.send('start', job)).status, 202);
  assert.equal((await rounds.send('start', { ...job, direction: undefined })).status, 409);
  const instance = rounds.instances.get('baozi:' + jobId);
  assert.equal((await instance.storage.get('job')).direction, 'zh-to-ru');
  await instance.job.alarm();
  const { round } = await (await rounds.send('status', { site: 'baozi', jobId })).json();
  assert.deepEqual(round.cards, pairs.map((card, id) => ({ id, zh: card.zh })));
  assert.equal((await openSession(round.token, env.DEEPSEEK_API_KEY, 'baozi')).direction, 'zh-to-ru');

  for (const [answer, expected] of [['Я пью чай каждый день', accepted], ['Я иногда пью чай', rejected]]) {
    const body = { site: 'baozi', token: round.token, checkId: crypto.randomUUID(), index: 0, answer, direction: 'ru-to-zh' };
    assert.equal((await checks.send('start', body)).status, 202);
    assert.equal((await checks.send('start', body)).status, 202);
    await checks.instances.get('baozi:' + body.checkId).job.alarm();
    const expectedResult = { status: 'done', verdict: { ...expected, reference: tea.ru } };
    for (const route of ['status', 'start', 'status']) {
      assert.deepEqual(await (await checks.send(route, body)).json(), expectedResult);
    }
    assert.deepEqual(JSON.parse(calls.at(-1).messages[1].content), { zh: tea.zh, reference: tea.ru, answer });
    assert.match(calls.at(-1).messages[0].content, /minor typos/);
  }
  assert.equal(calls.length, 5);
});

test('Russian check surfaces invalid model output as a retryable technical failure', async () => {
  const h = checkHarness();
  const token = await sealSession({ ...session(), direction: 'zh-to-ru' }, env.DEEPSEEK_API_KEY);
  const body = await checkBody({ token, answer: 'Я пью чай.' });
  const calls = mockQueue([{ correct: 'true', feedback: 'Верно.' }, { correct: true, feedback: 'Верно.' }]);
  await h.send('start', body);
  await h.instances.get('baozi:' + body.checkId).job.alarm();
  for (const route of ['status', 'start']) {
    const failed = await (await h.send(route, body)).json();
    assert.equal(failed.status, 'failed');
    assert.equal(failed.code, 'MODEL_FORMAT');
    assert.equal(failed.verdict, undefined);
  }
  const next = { ...body, checkId: crypto.randomUUID() };
  await h.send('start', next);
  await h.instances.get('baozi:' + next.checkId).job.alarm();
  assert.equal((await (await h.send('status', next)).json()).verdict.correct, true);
  assert.equal(calls.length, 2);
});

test('check has one durable identity: repeated/concurrent starts and lost results call DeepSeek once', async () => {
  const h = checkHarness(), body = await checkBody();
  const calls = mockQueue([verdict()]);
  const starts = await Promise.all(Array.from({ length: 5 }, () => h.send('start', body)));
  assert.ok(starts.every(r => r.status === 202)); assert.equal(calls.length, 0);
  const item = h.instances.get('baozi:' + body.checkId);
  assert.ok(item.alarm());
  let release;
  const upstream = globalThis.fetch;
  globalThis.fetch = async (...args) => { await new Promise(resolve => { release = resolve; }); return upstream(...args); };
  const running = item.job.alarm();
  while (!release) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal((await h.send('start', body)).status, 202);
  assert.equal((await h.send('status', body)).status, 202);
  assert.equal((await item.storage.get('job')).status, 'running');
  release(); await running;
  // Simulate losing the first result and recreating the DO instance from persisted storage.
  await h.send('status', body); item.revive();
  for (const route of ['status', 'start', 'status']) {
    const response = await h.send(route, body);
    assert.equal(response.status, 200); const result = await response.json();
    assert.equal(result.status, 'done'); assert.equal(result.verdict.correct, true);
  }
  await item.job.alarm(); assert.equal(calls.length, 1);
  const saved = await item.storage.get('job');
  assert.equal(saved.session, undefined); assert.equal(saved.answer, undefined);
});
test('check IDs are bound to round, answer, card and site; status never creates a job', async () => {
  const h = checkHarness(), body = await checkBody(); const calls = mockQueue([]);
  assert.equal((await h.send('status', body)).status, 404);
  assert.equal(await h.instances.get('baozi:' + body.checkId).storage.get('job'), undefined);
  assert.equal((await h.send('start', body)).status, 202);
  for (const changed of [{ answer: '你喝茶' }, { index: 1 }, { token: await sealSession(session(), env.DEEPSEEK_API_KEY) }]) {
    assert.equal((await h.send('start', { ...body, ...changed })).status, 409);
    assert.equal((await h.send('status', { ...body, ...changed })).status, 409);
  }
  assert.equal((await h.send('status', { ...body, site: 'chinese-quiz' })).status, 400);
  const token = await sealSession({ ...session(), site: 'chinese-quiz' }, env.DEEPSEEK_API_KEY);
  assert.equal((await h.send('status', { ...body, site: 'chinese-quiz', token })).status, 404);
  assert.equal((await h.send('start', { ...body, checkId: 'bad' })).status, 400);
  assert.equal(calls.length, 0);
});
test('terminal upstream error is cached; only an explicit new checkId starts another model call', async () => {
  const h = checkHarness(), body = await checkBody();
  const calls = mockQueue([new Response('', { status: 503 }), verdict()]);
  await h.send('start', body); await h.instances.get('baozi:' + body.checkId).job.alarm();
  for (const route of ['status', 'start', 'status']) {
    const result = await (await h.send(route, body)).json();
    assert.equal(result.status, 'failed'); assert.equal(result.code, 'UPSTREAM');
  }
  assert.equal(calls.length, 1);
  const next = { ...body, checkId: crypto.randomUUID() };
  await h.send('start', next); await h.instances.get('baozi:' + next.checkId).job.alarm();
  assert.equal((await (await h.send('status', next)).json()).status, 'done'); assert.equal(calls.length, 2);
});
test('interrupted storage commit/alarm replay never silently repeats a paid check', async () => {
  const h = checkHarness(), body = await checkBody(); const calls = mockQueue([verdict()]);
  await h.send('start', body); const item = h.instances.get('baozi:' + body.checkId);
  item.interruptWrite(); await assert.rejects(item.job.alarm(), /storage interrupted/);
  assert.equal((await item.storage.get('job')).status, 'running'); assert.equal(calls.length, 1);
  item.revive(); await item.job.alarm();
  const result = await (await h.send('status', body)).json();
  assert.equal(result.status, 'failed'); assert.equal(result.code, 'CHECK_INTERRUPTED'); assert.equal(calls.length, 1);
});
test('expired checks are removed without another model call', async () => {
  const h = checkHarness(), body = await checkBody(); const calls = mockQueue([]);
  await h.send('start', body); const item = h.instances.get('baozi:' + body.checkId);
  const stored = await item.storage.get('job'); await item.storage.put('job', { ...stored, expires: Date.now() - 1 });
  const response = await h.send('status', body); assert.equal(response.status, 404); assert.equal((await response.json()).terminal, true);
  await item.job.alarm(); assert.equal(await item.storage.get('job'), undefined); assert.equal(calls.length, 0);
});

function analysisHarness(overrides) {
  return verdictHarness(AnalysisJob, 'ANALYSIS_JOBS', '/analysis/', overrides);
}

function analysisBody() {
  return { site: 'baozi', checkId: crypto.randomUUID(), text: '我昨天去了图书馆。' };
}

const analysisVerdict = {
  verdict: 'correct',
  translation: 'Вчера я ходил в библиотеку.',
  grammar: 'Частица 了 указывает на завершённое действие.',
  naturalness: 'Порядок слов естественный.',
  corrected: '我昨天去了图书馆。',
  pinyin: 'Wǒ zuótiān qù le túshūguǎn.',
  issues: []
};

test('analysis starts once and returns the same verdict after polling and retrying', async () => {
  let charged = 0;
  const h = analysisHarness({ GENERATION_LIMITER: { limit: async ({ key }) => {
    assert.equal(key, 'analysis:192.0.2.1');
    charged++;
    return { success: true };
  } } });
  const body = analysisBody();
  const calls = mockQueue([analysisVerdict]);
  const started = await Promise.all([h.send('start', body), h.send('start', body)]);
  assert.ok(started.every(result => result.status === 202));
  assert.equal(charged, 1);
  assert.equal(calls.length, 0);
  assert.deepEqual(await (await h.send('status', body)).json(), { status: 'pending' });
  const item = h.instances.get('baozi:' + body.checkId);
  await item.job.alarm();
  item.revive();
  for (const route of ['status', 'start']) {
    const result = await h.send(route, body);
    assert.equal(result.status, 200);
    assert.deepEqual(await result.json(), { status: 'done', verdict: analysisVerdict });
  }
  await item.job.alarm();
  assert.equal(charged, 1);
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].messages[1].content), { text: body.text });
  assert.equal((await item.storage.get('job')).text, undefined);
});

test('analysis validates requests and binds each job ID to one text and site', async () => {
  const h = analysisHarness(), body = analysisBody(), calls = mockQueue([]);
  for (const route of ['start', 'status']) {
    const preflight = await worker.fetch(new Request('https://test.workers.dev/analysis/' + route, {
      method: 'OPTIONS', headers: { Origin: 'https://alehors-srs.github.io' }
    }), h.env);
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://alehors-srs.github.io');
    for (const invalid of [{ text: '俄'.repeat(1001) }, { text: 'No Chinese' }, { text: null }, { checkId: 'bad' }]) {
      assert.equal((await h.send(route, { ...body, ...invalid })).status, 400);
    }
  }
  assert.equal((await h.send('status', body)).status, 404);
  assert.equal(await h.instances.get('baozi:' + body.checkId).storage.get('job'), undefined);
  assert.equal((await h.send('start', body)).status, 202);
  assert.equal((await h.send('start', { ...body, text: '你好。' })).status, 409);
  assert.equal((await h.send('status', { ...body, text: '你好。' })).status, 409);
  assert.equal((await h.send('status', { ...body, site: 'chinese-quiz' })).status, 404);
  assert.equal((await worker.fetch(api('/analysis/start', body), env)).status, 503);
  assert.equal(calls.length, 0);
});

test('analysis start limit does not schedule an alarm or call DeepSeek', async () => {
  const h = analysisHarness({ GENERATION_LIMITER: { limit: async () => ({ success: false }) } });
  const body = analysisBody(), calls = mockQueue([]);
  assert.equal((await h.send('start', body)).status, 429);
  assert.equal(h.instances.get('baozi:' + body.checkId).alarm(), null);
  assert.equal((await h.send('status', body)).status, 404);
  assert.equal(calls.length, 0);
});

test('analysis caches upstream failures and rejects an incomplete model verdict', async () => {
  const h = analysisHarness();
  const calls = mockQueue([new Response('', { status: 503 }), { ...analysisVerdict, issues: [{}] }]);
  for (const code of ['UPSTREAM', 'MODEL_FORMAT']) {
    const body = analysisBody();
    assert.equal((await h.send('start', body)).status, 202);
    await h.instances.get('baozi:' + body.checkId).job.alarm();
    for (const route of ['status', 'start']) {
      const { status, code: errorCode } = await (await h.send(route, body)).json();
      assert.equal(status, 'failed');
      assert.equal(errorCode, code);
    }
  }
  assert.equal(calls.length, 2);
});
