"""Regression tests at the boundaries between Baozi's client modules."""
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import subprocess
import tempfile
import unittest

from scripts import build_file_app, prepare_site

ROOT = Path(__file__).resolve().parents[1]


class PageAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == 'script' and 'src' in values:
            self.scripts.append(values['src'])


class ClientContractTests(unittest.TestCase):
    def run_js(self, script, *args):
        result = subprocess.run(
            ['node', '--input-type=module', '-e', script, *map(str, args)],
            cwd=ROOT, encoding='utf-8', capture_output=True,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_pinyin_questions_keep_tones_and_exclude_other_readings(self):
        self.run_js("""
import assert from 'node:assert/strict';
import { createPinyinQuestions } from './js/quiz.js';
import { normalizeHskPinyin } from './js/hsk-stats.js';

const words = [
  ['行', 'háng'], ['行', 'xíng'], ['型', 'xing2'], ['航', 'háng'],
  ['马', 'mǎ'], ['码', 'mă'], ['妈', 'mā'], ['麻', 'má'],
  ['你好', 'nĭhăo'], ['拟好', 'ni3 hao3']
].map(([char, pinyin]) => ({ char, pinyin, translation: char }));

const questions = createPinyinQuestions(words, words.slice(0, 2), 10);
assert.equal(questions.length, 2);
for (const q of questions) {
  assert.equal(q.char, '行');
  assert.deepEqual(q.options.map(normalizeHskPinyin).sort(), [q.correct, 'mǎ', 'mā', 'má'].sort());
}
const [long] = createPinyinQuestions(words, [words[8]], 10);
assert.equal(long.char, '你好');
assert.equal(long.correct, 'nĭhăo');
assert.ok(long.options.includes(long.correct));
assert.equal(new Set(long.options.map(normalizeHskPinyin)).size, 4);

const small = words.slice(0, 7);
assert.deepEqual(createPinyinQuestions(small, small.slice(0, 2), 10), []);
assert.deepEqual(createPinyinQuestions(small, small, 10).map(q => q.char).sort(),
                 ['型', '航', '马', '码', '妈'].sort());
""")

    def test_dictionary_navigation_preserves_panels_and_resets_on_section_entry(self):
        self.run_js(r"""
import assert from 'node:assert/strict';
import { initializeNavigation } from './js/navigation.js';

class Element extends EventTarget {
  controls = new Map();
  attributes = new Map();
  classList = { toggle() {}, remove() {}, add() {} };
  hidden = false;
  click() { this.dispatchEvent(new Event('click')); }
  focus() { focused = this; }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getAttribute(name) { return this.attributes.get(name); }
  querySelector(selector) { return this.controls.get(selector); }
  querySelectorAll(selector) { return this.controls.get(selector) || []; }
}

let focused;
const formIds = ['dictionary-add-word', 'dictionary-add-photo'];
const ids = [
  'home', 'section-navigation', 'back-to-sections', 'tab6', 'dictionary-main',
  ...formIds, 'page-scroll-up', 'page-scroll-down'
];
const elements = Object.fromEntries(ids.map(id => [id, new Element()]));
const main = elements['dictionary-main'];
const panels = [main, ...formIds.map(id => elements[id])];
const openButtons = formIds.map(id => {
  const open = new Element();
  open.setAttribute('aria-controls', id);
  const panel = elements[id];
  panel.controls.set('[aria-controls="dictionary-main"]', new Element());
  panel.hidden = true;
  return open;
});
main.controls.set('.dictionary-panel-switch button', openButtons);
const tab = Object.assign(new Element(), { dataset: { tab: 'tab6' } });
globalThis.document = {
  getElementById: id => elements[id],
  querySelector: () => new Element(),
  querySelectorAll: selector => ({
    '.tab': [tab],
    '.tab-content:not(.word-panel)': [elements.tab6],
    '#tab6 > .dictionary-panel': panels
  })[selector] || []
};
globalThis.window = Object.assign(new EventTarget(), { scrollTo() {} });
initializeNavigation({ pause() {} });

const visible = panel => assert.deepEqual(panels.filter(panel => !panel.hidden), [panel]);
tab.click();
visible(main);
for (const [index, button] of openButtons.entries()) {
  const panel = panels[index + 1];
  const back = panel.querySelector('[aria-controls="dictionary-main"]');
  button.click();
  visible(panel);
  assert.equal(focused, back);
  const draft = new Element();
  panel.controls.set('draft', draft);

  back.click();
  visible(main);
  assert.equal(focused, button);
  button.click();
  assert.equal(panel.querySelector('draft'), draft);
  elements['back-to-sections'].click();
  assert.equal(elements.home.hidden, false);
  tab.click(); // HSK's edit action uses the same programmatic click.
  visible(main);
  assert.equal(panel.querySelector('draft'), draft);
}
""")

    def test_dictionary_reference_snapshot_duplicates_and_stale_refresh(self):
        self.run_js(r"""
import assert from 'node:assert/strict';
import { createDictionaryStore } from './js/dictionary-store.js';
import { createHskCounter } from './js/hsk-stats.js';
import { checkAnswer, checkPinyin, isExactWordMatch, normalizeWordPinyin, uniqueDictionaryWords } from './js/utils.js';

const document = new EventTarget();
document.hidden = false;
globalThis.document = document;
globalThis.window = new EventTarget();
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });

const word = (char, pinyin, translation) => ({ char, pinyin, translation });
const cached = word('你', 'nǐ', 'ты');
const local = word('好', 'hǎo', 'хорошо');
const added = word('猫', 'māo', 'кошка');
const duplicate = word(' 你\u200B ', ' NĬ ', ' ТЫ ');
const alternate = word('你', 'nǐ', 'Вы');
const count = createHskCounter([
  cached, local, added, word('见面', 'jiànmiàn', 'встретиться'),
  word('安慰', 'ānwèi', 'утешать'), word('暗示', 'ànshì', 'намекать')
].map(({ char, pinyin }, index) => ({ id: char, level: index + 1, char, pinyin })));
assert(isExactWordMatch(cached, duplicate));
assert.equal(normalizeWordPinyin(' NĬ '), 'nǐ');
assert.deepEqual(uniqueDictionaryWords([cached, duplicate, alternate]), [cached, alternate]);
assert(checkAnswer('  ВЕРНО! ', 'правильно;верно'));
assert(checkPinyin('ni3', 'nǐ'));
assert(!checkPinyin('ní hao', 'nǐ'));

const config = { customWordsKey: 'BAOZI_custom_words', sharedCacheKey: 'BAOZI_shared_dictionary_v1' };
const otherKey = 'Chinese-quiz_custom_words';
const storage = new Map([
  [config.customWordsKey, JSON.stringify([local, duplicate, local])],
  [config.sharedCacheKey, JSON.stringify({ words: [cached], version: 'a', savedAt: 123 })],
  [otherKey, JSON.stringify([alternate])]
]);
globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
const dictionary = [word('李', 'lǐ', 'Ли')];
window.dictionary = dictionary;
const reads = [], changes = [];
const store = createDictionaryStore({
  config, dictionary,
  requestSheets(action) {
    assert.equal(action, 'getDictionary');
    return new Promise(resolve => reads.push(resolve));
  },
  onChange(focusWord) { changes.push({ snapshot: store.snapshot(), focusWord, stats: count(store.words) }); }
});
store.initialize();
assert.strictEqual(store.words, dictionary);
assert.strictEqual(window.dictionary, dictionary);
assert.deepEqual(dictionary, [cached, local]);
assert.deepEqual(JSON.parse(storage.get(config.customWordsKey)), [local]);
assert(store.sharedEntries().has(dictionary[0]));
assert(!store.sharedEntries().has(dictionary[1]));
assert.equal(changes.at(-1).stats.total, 2);
assert.equal(reads.length, 1);
const startedRound = store.snapshot();

store.beginMutation('add');
assert(store.isAdding());
assert(!store.isEditing());
assert(store.rememberConfirmedSharedWord(added));
assert.equal(changes.at(-1).stats.levels[2].learned, 1);
store.finishMutation();
assert(!store.isAdding());
reads[0]({ version: 'b'.repeat(64), words: [cached] });
await new Promise(resolve => setTimeout(resolve, 20));

assert.equal(reads.length, 2);
assert.deepEqual(dictionary, [cached, added, local]);
reads[1]({ version: 'c'.repeat(64), words: [cached, added, alternate] });
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(dictionary, [cached, added, alternate, local]);
assert.equal(changes.at(-1).stats.total, 3);
assert.deepEqual(startedRound, [cached, local]);
assert.notStrictEqual(startedRound[0], dictionary[0]);
assert.deepEqual(JSON.parse(storage.get(otherKey)), [alternate]);
assert.equal(JSON.parse(storage.get(config.sharedCacheKey)).version, 'c'.repeat(64));

store.beginMutation('edit');
const edited = word('猫', 'mào', 'кот');
assert(store.replaceConfirmedSharedWord(added, edited));
store.rebuildWorkingDictionary(edited);
assert.deepEqual(dictionary, [cached, edited, alternate, local]);
assert.deepEqual(changes.at(-1).snapshot, dictionary);
assert.strictEqual(changes.at(-1).focusWord, edited);
assert.equal(changes.at(-1).stats.levels[2].learned, 0);
assert.equal(changes.at(-1).stats.needsReview, 1);
store.finishMutation();

// Removing a row in Sheets arrives as a new authoritative dictionary.
assert.equal(reads.length, 3);
reads[2]({ version: 'd'.repeat(64), words: [cached, alternate] });
await new Promise(resolve => setTimeout(resolve, 0));
assert.deepEqual(dictionary, [cached, alternate, local]);
assert.equal(changes.at(-1).stats.total, 2);
assert.equal(changes.at(-1).stats.needsReview, 0);
""")

    def test_dictionary_record_counts_follow_store_independently_of_hsk(self):
        self.run_js(r"""
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createDictionaryStore } from './js/dictionary-store.js';
import { initializeHskStats } from './js/hsk-stats.js';

class Element extends EventTarget {
  textContent = '';
  children = [];
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute() {}
}

const html = fs.readFileSync('index.html', 'utf8');
const countElements = Array.from(html.matchAll(/<p\b[^>]*\bdata-dictionary-record-count\b[^>]*>/g),
  () => new Element());
assert.equal(countElements.length, 2);

const status = {
  'hsk-stats': { dataset: { reference: 'data/hsk-vocab.json' } },
  'hsk-summary': { hidden: true },
  'hsk-levels': new Element(),
  'hsk-status': new Element(),
  'hsk-outside': new Element(),
  'hsk-review': new EventTarget(),
  'hsk-dialog': Object.assign(new EventTarget(), { open: false, querySelector: () => new Element() }),
  'hsk-dialog-title': new Element(),
  'hsk-dialog-words': new Element(),
  'hsk-level-dialog': Object.assign(new EventTarget(), { open: false }),
  'hsk-level-dialog-title': new Element(),
  'hsk-level-dialog-words': new Element()
};
const document = new EventTarget();
document.getElementById = id => status[id];
document.createElement = () => new Element();
document.querySelectorAll = selector => {
  assert.equal(selector, '[data-dictionary-record-count]');
  return countElements;
};
globalThis.document = document;
globalThis.window = new EventTarget();
window.dictionary = [];
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
const storage = new Map();
globalThis.localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) };
let resolveReference;
globalThis.fetch = () => new Promise(resolve => { resolveReference = resolve; });

let resolveSync;
let store;
const noop = () => {};
const dependencies = {
  document, window, navigator,
  createDictionaryStore(options) { return (store = createDictionaryStore(options)); },
  initializeHskStats,
  readConfig: () => ({ customWordsKey: 'custom', sharedCacheKey: 'shared' }),
  createSheetsApi: () => ({ requestSheets: () => new Promise(resolve => { resolveSync = resolve; }) }),
  createAiApi: () => ({}),
  initializeDictionaryUI: () => ({ refresh: noop }),
  initializeDictionaryPhoto: () => ({ updateDuplicates: noop }),
  initializeNavigation: noop, initializeWordPractice: noop, initializeNames: noop,
  initializeQuiz: noop, initializeHanziPractice: noop, initializeSentences: noop, speakChinese: noop
};
const app = fs.readFileSync('app.js', 'utf8').replace(/^import .*;$/gm, '');
vm.runInNewContext(app, dependencies);

const assertCounts = count => {
  assert.deepEqual(countElements.map(element => element.textContent),
    Array(2).fill('Записей в словаре — ' + count));
};
assertCounts(0);
const first = { char: '下', pinyin: 'xià', translation: 'вниз' };
const second = { ...first, translation: 'следующий' };
resolveSync({ version: 'test', words: [first, second] });
await new Promise(resolve => setImmediate(resolve));
assertCounts(2);
assert.equal(status['hsk-summary'].hidden, true);

const reference = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
resolveReference({ ok: true, json: () => Promise.resolve(reference) });
await new Promise(resolve => setImmediate(resolve));
const learned = () => status['hsk-levels'].children.map(row => row.children[1].value);
assert.equal(status['hsk-summary'].hidden, false);
assert.equal(learned().reduce((sum, level) => sum + level, 0), 1);
assertCounts(2);

assert(store.rememberConfirmedSharedWord({ ...first, translation: 'спускаться' }));
assertCounts(3);
assert.equal(learned().reduce((sum, level) => sum + level, 0), 1);
""", build_file_app.HSK_REFERENCE)

    def test_hsk_reference_and_unique_positions(self):
        self.run_js(r"""
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHskCounter } from './js/hsk-stats.js';

const reference = JSON.parse(fs.readFileSync(process.argv[1], 'utf8'));
const count = createHskCounter(reference);
assert.deepEqual(count([]).levels, [300, 200, 500, 1000, 1600, 1800].map((total, index) => ({
  level: index + 1, learned: 0, total
})));
for (const entry of reference) {
  const { id, char, pinyin, level, variants = [] } = entry;
  for (const form of [{ char, pinyin }, ...variants]) {
    const word = { char, pinyin, ...form, hskEntryId: id };
    const stats = count([word]);
    assert.equal(stats.total, 1);
    assert.deepEqual(stats.matchesByLevel.get(level).get(id), [word], id);
  }
}
for (const [char, pinyin] of [
  ['点', 'diǎn'], ['会', 'huì'], ['两', 'liǎng'], ['等', 'děng'],
  ['过去', 'guòqù'], ['花', 'huā'], ['站', 'zhàn'], ['生', 'shēng']
]) {
  assert.equal(count([{ char, pinyin }]).needsReview, 1, char);
}

const fixture = [
  { id: 'bank', level: 1, char: '银行', pinyin: 'yínháng', variants: [{ char: '銀行' }] },
  { id: 'walk', level: 2, char: '行', pinyin: 'xíng' },
  { id: 'row', level: 3, char: '行', pinyin: 'háng' },
  { id: 'green', level: 4, char: '绿', pinyin: 'lǜ' },
  { id: 'clap', level: 4, char: '拍', pinyin: 'pāi' },
  { id: 'jacket', level: 4, char: '皮袄', pinyin: 'pí’ǎo' },
  { id: 'daughter', level: 4, char: '女儿', pinyin: 'nǚ’ér' },
  { id: 'comfort', level: 5, char: '安慰', pinyin: 'ānwèi' },
  { id: 'hint', level: 6, char: '暗示', pinyin: 'ànshì' }
];
const countFixture = createHskCounter(fixture);
const words = [
  { char: '银行', pinyin: 'yín háng', translation: 'банк' },
  { char: ' 银行 ', pinyin: ' YIN2  HANG2 ', translation: 'банковское учреждение' },
  { char: '銀行', pinyin: 'yin2hang2' },
  { char: '行', pinyin: 'xing2' },
  { char: '行', pinyin: 'HÁNG' },
  { char: '行', pinyin: '' },
  { char: '行', pinyin: 'xing4' },
  { char: '行', pinyin: 'xìng' },
  { char: '绿', pinyin: 'lu:4' },
  { char: '绿', pinyin: 'lv4' },
  { char: '绿', pinyin: 'lu4' },
  { char: '女儿', pinyin: 'nv3 er2' },
  { char: '女儿', pinyin: "nü3'er2" },
  { char: '拍', pinyin: 'pai4' },
  { char: '带背光', pinyin: 'dài bèiguāng' },
  { char: '带背光', pinyin: 'dai4 bei4 guang1' }
];
const { review, matchesByLevel, outsideWords, ...stats } = countFixture(words);
assert.deepEqual(stats, {
  total: 10,
  levels: [
    { level: 1, learned: 1, total: 1 },
    { level: 2, learned: 1, total: 1 },
    { level: 3, learned: 1, total: 1 },
    { level: 4, learned: 2, total: 4 },
    { level: 5, learned: 0, total: 1 },
    { level: 6, learned: 0, total: 1 }
  ],
  outside: 1,
  needsReview: 5
});
assert.deepEqual(matchesByLevel.get(1).get('bank'), words.slice(0, 3));
assert.equal(outsideWords.size, stats.outside);
assert.deepEqual(outsideWords.get(countFixture.match(words.at(-1)).key), words.slice(-2));
for (const { level, learned } of stats.levels) assert.equal(matchesByLevel.get(level).size, learned);
assert.deepEqual(review.find(({ word }) => word.pinyin === 'xing4').readings, ['xíng', 'háng']);
assert.equal(review.find(({ word }) => word.pinyin === 'xing4').candidates.length, 0);
assert.equal(countFixture([{ char: '皮袄', pinyin: 'pi2ao3' }]).levels[3].learned, 1);
assert.equal(countFixture([{ char: '皮袄', pinyin: 'piao3' }]).needsReview, 1);
assert.equal(count([{ char: '爸爸', pinyin: 'ba4ba0' }, { char: '爸爸', pinyin: 'ba4 ba5' }]).levels[0].learned, 1);
assert.equal(count([{ char: '谁', pinyin: 'shei2' }, { char: '谁', pinyin: 'shui2' }]).total, 1);
assert.equal(count([{ char: '熟', pinyin: 'shóu' }]).levels[3].learned, 1);

const meeting = { char: '会', pinyin: 'hui4', translation: 'собрание' };
const ability = { ...meeting, pinyin: 'huì', translation: 'уметь' };
const spending = { char: '花', pinyin: 'huā', translation: 'тратить' };
const flower = { ...spending, translation: 'цветок' };
assert.deepEqual(count.match(meeting).candidates.map(entry => entry.level), [1, 3]);
assert.deepEqual(count.match(spending).candidates.map(entry => entry.level), [2, 2]);
assert.match(count.match(spending).candidates[0].hintRu, /Тратить/);
assert.match(count.match(spending).candidates[1].hintRu, /Цветок/);
assert.deepEqual(count([meeting, ability]).review.map(entry => entry.word), [meeting, ability]);
assert.equal(count([{ ...meeting, hskEntryId: 'hsk2-花-huā' }]).needsReview, 1);
const bound = [
  { ...meeting, hskEntryId: 'hsk3-会-huì' },
  { ...ability, hskEntryId: 'hsk1-会-huì' },
  { ...spending, hskEntryId: 'hsk2-花-huā' },
  { ...flower, hskEntryId: 'hsk2-花-huā-2' },
  { ...flower, translation: 'цветы', hskEntryId: 'hsk2-花-huā-2' }
];
const boundStats = count(bound);
assert.deepEqual(boundStats.levels.map(level => level.learned), [1, 2, 1, 0, 0, 0]);
assert.equal(boundStats.needsReview, 0);
assert.equal(count([meeting]).matchesByLevel.get(3).size, 0);
assert.deepEqual(boundStats.matchesByLevel.get(3).get(bound[0].hskEntryId), [bound[0]]);
assert.deepEqual(boundStats.matchesByLevel.get(2).get(bound[2].hskEntryId), [bound[2]]);
assert.deepEqual(boundStats.matchesByLevel.get(2).get(bound[3].hskEntryId), bound.slice(3));
assert.equal(count([{ ...bound[0], hskEntryId: '' }]).needsReview, 1);

const book = { char: '本', pinyin: 'ben3', translation: 'счётное слово для книг' };
const savedBook = { ...book, hskEntryId: 'hsk1-本-běn' };
const beforeNewCandidate = createHskCounter(reference.filter(entry => entry.id !== 'hsk5-本-běn'));
assert.equal(beforeNewCandidate([book]).levels[0].learned, 1);
assert.equal(beforeNewCandidate([savedBook]).levels[0].learned, 1);
assert.deepEqual(count.match(book).candidates.map(entry => entry.id), ['hsk1-本-běn', 'hsk5-本-běn']);
const withNewCandidate = count([savedBook, { ...book, translation: 'основа' }]);
assert.deepEqual(withNewCandidate.matchesByLevel.get(1).get(savedBook.hskEntryId), [savedBook]);
assert.equal(withNewCandidate.levels[4].learned, 0);
assert.equal(withNewCandidate.needsReview, 1);
assert.equal(withNewCandidate.review[0].word.translation, 'основа');

const deputy = { char: '副', pinyin: 'fù' };
assert.deepEqual(count.match(deputy).candidates.map(entry => entry.id), ['hsk5-副-fù', 'hsk6-副-fù']);
assert.equal(count([deputy]).needsReview, 1);

for (const [word, expected] of [
  [{ char: '称', pinyin: 'chēng' }, [
    ['hsk5-称-chēng', 'взвешивать'], ['hsk5-称-chēng-2', 'называть; именовать; заявлять']
  ]],
  [{ char: '局', pinyin: 'jú' }, [
    ['hsk6-局-jú', 'счётное слово для партий, раундов и сетов'],
    ['hsk6-局-jú-2', 'управление; бюро; положение дел; ситуация']
  ]]
]) {
  const [{ level }] = count.match(word).candidates;
  assert.deepEqual(count.match(word).candidates.map(({ id, hintRu }) => [id, hintRu]), expected);
  assert.equal(count([word]).needsReview, 1);
  const wordsWithBindings = expected.map(([hskEntryId, translation]) => ({ ...word, translation, hskEntryId }));
  const stats = count(wordsWithBindings);
  assert.equal(stats.levels[level - 1].learned, 2);
  assert.equal(stats.needsReview, 0);
}

const alias = { char: '銀行', pinyin: 'yin2hang2' };
const duplicateRefs = createHskCounter([
  ...fixture.slice(1),
  { ...fixture[0], variants: [{ char: '銀行' }, alias] },
  { ...alias, id: 'foreign-bank', level: 2 }
]);
assert.deepEqual(duplicateRefs.match(alias).candidates.map(entry => entry.id), ['bank', 'foreign-bank']);
""", build_file_app.HSK_REFERENCE)

    def test_sheets_transport_validates_responses_and_cleans_up(self):
        self.run_js(r"""
import assert from 'node:assert/strict';
import { createSheetsApi } from './js/sheets-api.js';

globalThis.window = new EventTarget();
globalThis.location = { origin: 'https://trainer.example' };
Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
const posts = [], timers = new Map();
let timerId = 0;
globalThis.setTimeout = (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; };
globalThis.clearTimeout = id => timers.delete(id);
globalThis.document = {
  body: { append(frame, form) { form.frame = frame; } },
  createElement(tag) {
    return {
      tag, removed: false,
      appendChild(input) { this.input = input; },
      remove() { this.removed = true; },
      submit() { posts.push({ form: this, frame: this.frame, payload: JSON.parse(this.input.value) }); }
    };
  }
};
const endpoint = 'https://script.google.com/macros/s/test/exec';
const { requestSheets, sendWordToSheets } = createSheetsApi({ sheetsWebAppUrl: endpoint, siteUrl: location.origin + '/Baozi/' });
const sample = { char: '你', pinyin: 'nǐ', translation: 'ты' };
const changed = { ...sample, translation: 'Вы' };
function message(data, origin = 'https://sandbox-script.googleusercontent.com') {
  window.dispatchEvent(Object.assign(new Event('message'), { origin, data }));
}
function reply(post, result, origin) {
  message({ type: 'baozi-sheets-result', requestId: post.payload.requestId, ...result }, origin);
}

const add = sendWordToSheets(sample);
let [post] = posts;
assert.deepEqual(post.payload, { action: 'addWord', word: sample, requestId: post.payload.requestId });
assert.match(post.payload.requestId, /^[a-f0-9]{32}$/);
assert.equal(post.form.method, 'POST');
assert.equal(post.form.action, endpoint);
assert.equal(post.form.target, post.frame.name);
assert.equal(post.form.input.name, 'payload');
assert.equal([...timers.values()][0].delay, 45000);
reply(post, { status: 'added', word: changed }, 'https://unrelated.example');
reply(post, { requestId: 'stale', status: 'added', word: changed });
assert(!post.form.removed);
reply(post, { status: 'duplicate', word: { ...sample, pinyin: 'nĭ' } });
assert.equal((await add).status, 'duplicate');
assert(post.form.removed && post.frame.removed && !timers.size);

const edit = requestSheets('updateWord', changed, sample);
post = posts.at(-1);
assert.deepEqual(post.payload, { action: 'updateWord', requestId: post.payload.requestId, word: changed, originalWord: sample });
assert.notEqual(post.payload.requestId, posts[0].payload.requestId);
reply(post, { status: 'updated', word: changed }, 'https://script.google.com');
assert.deepEqual((await edit).word, changed);

const batch = requestSheets('addWords', [sample, changed]);
post = posts.at(-1);
assert.deepEqual(post.payload, { action: 'addWords', requestId: post.payload.requestId, words: [sample, changed] });
reply(post, { status: 'batch', entries: [{ status: 'added', word: changed }, { status: 'duplicate', word: sample }] });
await assert.rejects(batch, /Некорректный|некорректный/);
assert(post.form.removed && post.frame.removed);

const read = requestSheets('getDictionary');
post = posts.at(-1);
assert.deepEqual(post.payload, { action: 'getDictionary', requestId: post.payload.requestId });
const bound = { ...changed, hskEntryId: 'hsk1-你-nǐ' };
reply(post, { status: 'dictionary', version: 'a'.repeat(64), words: [sample, bound] });
assert.deepEqual((await read).words, [sample, bound]);

const binding = requestSheets('setHskBinding', bound, changed);
post = posts.at(-1);
assert.deepEqual(post.payload, {
  action: 'setHskBinding', requestId: post.payload.requestId, word: bound, originalWord: changed
});
reply(post, { status: 'hskBindingUpdated', word: bound });
assert.deepEqual((await binding).word, bound);

const reset = requestSheets('setHskBinding', { ...bound, hskEntryId: '' }, bound);
post = posts.at(-1);
reply(post, { status: 'hskBindingUpdated', word: bound });
await assert.rejects(reset, /некорректный/);

const timeout = sendWordToSheets(sample);
post = posts.at(-1);
[...timers.values()][0].fn();
await assert.rejects(timeout, /Подтверждение не получено/);
assert(post.form.removed && post.frame.removed && !timers.size);
""")

    def test_dictionary_ai_requests_preserve_paths_payload_and_signal(self):
        self.run_js(r"""
import assert from 'node:assert/strict';
import { createAiApi } from './js/ai-api.js';
const requests = [];
let response;
globalThis.fetch = async (url, init) => { requests.push([url, init]); return response.clone(); };
const api = createAiApi({ aiApiUrl: 'https://worker.example/ignored', aiSiteId: 'chinese-quiz' });
const signal = new AbortController().signal;
const option = { char: '猫', pinyin: 'māo', translation: 'кошка' };
response = Response.json({ options: [option, { ...option, pinyin: '' }] });
assert.deepEqual(await api.fetchWordOptions('кошка', 'ru-zh', signal), [option]);
for (const [direction, query] of [['ru-zh', 'кошка'], ['zh-ru', '猫']]) {
  if (direction === 'zh-ru') await api.fetchWordOptions(query, direction, signal);
  const [url, init] = requests.at(-1);
  assert.equal(url.href, 'https://worker.example/dictionary/lookup');
  assert.equal(init.method, 'POST');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.strictEqual(init.signal, signal);
  assert.deepEqual(JSON.parse(init.body), { site: 'chinese-quiz', query, direction });
}
response = Response.json({ code: 'TIMEOUT' }, { status: 504 });
await assert.rejects(api.fetchWordOptions('猫', 'zh-ru', signal), /повторите попытку/);
const photo = { words: [option], hasMore: false };
response = Response.json(photo);
assert.deepEqual(await api.fetchPhotoWords('image-data', signal), photo);
const [url, init] = requests.at(-1);
assert.equal(url.href, 'https://worker.example/dictionary/photo');
assert.strictEqual(init.signal, signal);
assert.deepEqual(JSON.parse(init.body), { site: 'chinese-quiz', image: 'image-data' });
""")

    def test_build_paths_and_service_worker_update_are_release_consistent(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / 'site'
            version = prepare_site.prepare(ROOT, path)
            html = (path / 'index.html').read_text(encoding='utf-8')
            parser = PageAssets()
            parser.feed(html)
            prefix = f'assets/{version}/'
            self.assertEqual(
                [url for url in parser.scripts if not url.startswith('https://')],
                [prefix + name for name in build_file_app.DATA_SCRIPTS],
            )
            self.assertIn(f"script.src = '{prefix}app.js'", html)
            self.assertIn(f"script.src = '{prefix}app.file.js'", html)
            self.assertIn(f'data-reference="{prefix}{build_file_app.HSK_REFERENCE}"', html)
            hsk_reference = (ROOT / build_file_app.HSK_REFERENCE).read_bytes()
            self.assertEqual((path / prefix / build_file_app.HSK_REFERENCE).read_bytes(), hsk_reference)
            self.assertIn((ROOT / build_file_app.HSK_REFERENCE).read_text(encoding='utf-8').strip(),
                          (path / prefix / build_file_app.FILE_APP).read_text(encoding='utf-8'))
            self.assertEqual(
                {p.relative_to(path / prefix).as_posix() for p in (path / prefix).rglob('*.js')},
                set(prepare_site.JAVASCRIPT),
            )
            for name in build_file_app.MODULE_FILES:
                source = (path / prefix / name).read_text(encoding='utf-8')
                for specifier in re.findall(r"^import .* from '([^']+)';", source, re.MULTILINE):
                    self.assertTrue(((path / prefix / name).parent / specifier).is_file(), (name, specifier))
            worker = (path / 'sw.js').read_text(encoding='utf-8')
            manifest = re.search(r'^const JAVASCRIPT_FILES = (\[.*\]);$', worker, re.MULTILINE)
            self.assertIsNotNone(manifest)
            self.assertEqual(
                json.loads(manifest[1]), [prefix + name for name in (*build_file_app.DATA_SCRIPTS, *build_file_app.MODULE_FILES)]
            )
            self.run_js(r"""
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
const [root, version] = process.argv.slice(1);
const worker = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
for (const site of ['Baozi', 'chinese-quiz']) {
  const scope = 'https://trainer.example/' + site + '/';
  const neighbor = site === 'Baozi' ? 'chinese-quiz' : 'Baozi';
  const key = 'chinese-trainer:' + scope + ':';
  const versions = { old: '1'.repeat(20), incomplete: '2'.repeat(20), sibling: '3'.repeat(20) };
  const sibling = 'chinese-trainer:https://trainer.example/' + neighbor + '/:' + versions.sibling;
  const keys = new Map(), handlers = new Map();
  const url = file => new URL(file, scope).href;
  const cacheKey = request => typeof request === 'string' ? request : request.url;
  const moduleUrl = url('assets/' + version + '/js/hanzi.js');
  const hskUrl = url('assets/' + version + '/data/hsk-vocab.json');
  const indexUrl = url('index.html');
  let loadFailure, wrongMime, staleHtml, offline = false, installs = 0, claims = 0;
  let realNetwork = 0;
  async function response(request) {
    realNetwork++;
    const address = new URL(request.url);
    const file = address.pathname.slice(new URL(scope).pathname.length);
    if (offline) throw Error('offline');
    if (loadFailure === request.url) return new Response('missing', { status: 404 });
    if (request.url === indexUrl && staleHtml) return new Response('<html>previous build</html>');
    const body = fs.readFileSync(path.join(root, file));
    return new Response(body, {
      headers: { 'Content-Type': wrongMime === request.url ? 'text/html' :
        file.endsWith('.js') ? 'text/javascript' : file.endsWith('.json') ? 'application/json' : 'text/html' }
    });
  }
  async function open(name) {
    if (!keys.has(name)) keys.set(name, new Map());
    const cache = keys.get(name);
    return {
      async addAll(requests) {
        const responses = await Promise.all(requests.map(response));
        if (responses.some(answer => !answer.ok)) throw Error('precache failure');
        requests.forEach((request, index) => cache.set(request.url, responses[index]));
      },
      async match(request) { return cache.get(cacheKey(request))?.clone(); },
      async put(request, value) { cache.set(cacheKey(request), value.clone()); }
    };
  }
  const caches = {
    open, async keys() { return [...keys.keys()]; },
    async delete(name) { return keys.delete(name); },
    async match(request, { cacheName }) {
      return keys.get(cacheName)?.get(cacheKey(request))?.clone();
    }
  };
  vm.runInNewContext(worker, {
    URL, Request, Response, caches, fetch: response,
    self: {
      registration: { scope }, location: new URL(scope),
      skipWaiting: async () => { installs++; },
      clients: { claim: async () => { claims++; } },
      addEventListener(type, handler) { handlers.set(type, handler); }
    }
  });
  const trigger = (type, options = {}) => {
    let result;
    handlers.get(type)({ ...options, waitUntil(p) { result = p; }, respondWith(p) { result = p; } });
    return result;
  };
  const old = await open(key + versions.old);
  const oldUrl = url('app.js?v=' + versions.old);
  const oldHskUrl = url('assets/' + versions.old + '/data/hsk-vocab.json');
  await old.put(oldUrl, new Response('classic app'));
  await old.put(oldHskUrl, new Response('previous HSK vocabulary'));
  await old.put(indexUrl, new Response('old page'));
  await open(key + versions.incomplete);
  await open(sibling);
  await open('baozi-v2-reggae');

  loadFailure = moduleUrl;
  await assert.rejects(trigger('install'), /precache failure/);
  assert.equal(installs, 0);
  loadFailure = null;
  staleHtml = true;
  await assert.rejects(trigger('install'), /does not match/);
  assert.equal(installs, 0);
  staleHtml = false;
  wrongMime = moduleUrl;
  await assert.rejects(trigger('install'), /MIME/);
  assert.equal(installs, 0);
  wrongMime = hskUrl;
  await assert.rejects(trigger('install'), /HSK reference MIME/);
  assert.equal(installs, 0);
  wrongMime = null;
  await trigger('install');
  assert.equal(installs, 1);
  await trigger('activate');
  assert.equal(claims, 1);
  assert(keys.has(key + versions.old));
  assert(keys.has(sibling));
  assert(!keys.has(key + versions.incomplete));
  assert.equal(keys.has('baozi-v2-reggae'), site !== 'Baozi');

  offline = true;
  const networkCount = realNetwork;
  const request = (href, mode = 'same-origin') => ({ request: { url: href, method: 'GET', mode } });
  assert.match(await (await trigger('fetch', request(scope, 'navigate'))).text(), new RegExp(version));
  assert.match(await (await trigger('fetch', request(moduleUrl))).text(), /initializeHanziPractice/);
  assert.equal((await (await trigger('fetch', request(hskUrl))).json()).length, 5400);
  assert.equal(await (await trigger('fetch', request(oldHskUrl))).text(), 'previous HSK vocabulary');
  assert.equal(await (await trigger('fetch', request(oldUrl))).text(), 'classic app');
  assert.equal(trigger('fetch', request(moduleUrl + '?unexpected=1')), undefined);
  assert.equal(trigger('fetch', request(url('private'))), undefined);
  assert.equal(trigger('fetch', request('https://trainer.example/' + neighbor + '/')), undefined);
  assert.equal(realNetwork, networkCount);
}
""", path, version)


if __name__ == '__main__':
    unittest.main()
