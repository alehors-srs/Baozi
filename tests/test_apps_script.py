from pathlib import Path
import subprocess
import unittest


ROOT = Path(__file__).resolve().parents[1]


class AppsScriptTests(unittest.TestCase):
    def test_dictionary_posts_write_only_the_expected_rows_and_cells(self):
        js = r"""
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';

const requestId = 'c'.repeat(32);
const standardHeader = ['char', 'pinyin', 'translation', 'hskEntryId'];
const first = { char: '会', pinyin: 'huì', translation: 'уметь' };
const second = { char: '花', pinyin: 'huā', translation: 'цветок' };
let rows = [standardHeader, Object.values(first), Object.values(second)];
let writes = [];
let changeBeforeRowRead;
let failWrite = false;
let locked = false;
let lockAvailable = true;
let flushes = 0;
const sheet = {
  getLastRow: () => rows.length,
  getLastColumn: () => Math.max(...rows.map(row => row.length)),
  getMaxRows: () => rows.length + 10,
  getRange(row, column, height, width) {
    const write = values => {
      assert(locked);
      if (failWrite) throw Error('Synthetic Google Sheets failure');
      writes.push({ row, column, values });
      for (let i = 0; i < values.length; i++) {
        rows[row - 1 + i] ??= [];
        for (let j = 0; j < values[i].length; j++) {
          rows[row - 1 + i][column - 1 + j] = values[i][j].replace(/^'/, '');
        }
      }
    };
    return {
      getDisplayValues() {
        assert(locked);
        if (row > 1 && changeBeforeRowRead) {
          changeBeforeRowRead();
          changeBeforeRowRead = undefined;
        }
        return Array.from({ length: height }, (_, i) =>
          Array.from({ length: width }, (_, j) => rows[row - 1 + i]?.[column - 1 + j] ?? ''));
      },
      setValue: value => write([[value]]),
      clearContent: () => write([['']]),
      setValues: write,
      setNumberFormat: value => assert.equal(value, '@')
    };
  }
};

const context = vm.createContext({
  PropertiesService: { getScriptProperties: () => ({
    getProperty(name) {
      assert.equal(name, 'SPREADSHEET_ID');
      return 'fixture';
    }
  }) },
  SpreadsheetApp: {
    openById(id) {
      assert.equal(id, 'fixture');
      return { getSheetByName(name) { assert.equal(name, 'words'); return sheet; } };
    },
    flush() { assert(locked); flushes++; }
  },
  LockService: { getScriptLock: () => ({
    tryLock(timeout) {
      assert.equal(timeout, 15000);
      assert(!locked);
      return locked = lockAvailable;
    },
    releaseLock() { assert(locked); locked = false; }
  }) },
  Utilities: {
    DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
    computeDigest: (algo, input, charset) => [...createHash(algo).update(input, charset).digest()]
  },
  HtmlService: {
    XFrameOptionsMode: { ALLOWALL: 'allowall' },
    createHtmlOutput: html => ({ setXFrameOptionsMode: () => html })
  },
  console: { error() {} }
});
vm.runInContext(fs.readFileSync('apps-script/code.gs', 'utf8'), context);

function post(action, args = {}) {
  const body = context.doPost({ parameter: { payload: JSON.stringify({ requestId, action, ...args }) } });
  assert(!locked);
  let result;
  const source = body.split('<script>')[1].split('</script>')[0];
  vm.runInNewContext(source, { window: { top: { postMessage(data, origin) {
    assert.equal(origin, 'https://alehors-srs.github.io');
    result = JSON.parse(JSON.stringify(data));
  } } } });
  assert.equal(result.type, 'baozi-sheets-result');
  assert.equal(result.requestId, requestId);
  return result;
}

const bind = (originalWord, hskEntryId) => post('setHskBinding', {
  originalWord, word: { ...originalWord, hskEntryId }
});
const id1 = 'hsk1-会-huì', id3 = 'hsk3-会-huì';
const before = post('getDictionary');
assert.deepEqual(before.words, [first, second]);
assert.match(before.version, /^[0-9a-f]{64}$/);

failWrite = true;
assert.equal(bind(first, id1).status, 'error');
assert.deepEqual(writes, []);
assert.equal(post('getDictionary').version, before.version);
failWrite = false;
let reply = bind(first, id1);
assert.equal(reply.status, 'hskBindingUpdated');
assert.deepEqual(reply.word, { ...first, hskEntryId: id1 });
assert.deepEqual(writes, [{ row: 2, column: 4, values: [[id1]] }]);
assert.equal(flushes, 1);
assert.equal(bind(first, id1).status, 'hskBindingUpdated'); // Lost acknowledgement retry.
assert.equal(writes.length, 1);
const saved = post('getDictionary');
assert.notEqual(saved.version, before.version);
assert.deepEqual(saved.words, [reply.word, second]);

assert.match(bind(first, id3).message, /Привязка.*изменилась/);
reply = bind(saved.words[0], id3);
assert.equal(reply.word.hskEntryId, id3);
assert.deepEqual(writes.at(-1), { row: 2, column: 4, values: [[id3]] });
reply = bind(reply.word, '');
assert.equal(reply.word.hskEntryId, '');
assert.deepEqual(writes.at(-1), { row: 2, column: 4, values: [['']] });
assert.equal(post('getDictionary').version, before.version);
assert.match(bind(first, '=NOT_A_BINDING').message, /Некорректный ID/);

const flowerId = 'hsk2-花-huā-2';
changeBeforeRowRead = () => { rows[2] = ['花', 'huā', 'узор']; };
const count = writes.length;
assert.match(bind(second, flowerId).message, /изменилась или удалена/);
assert.equal(writes.length, count);
assert.match(bind(second, flowerId).message, /изменилась или удалена/);
rows[2] = Object.values(second);
rows.splice(1, 0, rows.pop()); // A reorder must not write by old row number.
reply = bind(second, flowerId);
assert.equal(reply.word.hskEntryId, flowerId);
assert.deepEqual(writes.at(-1), { row: 2, column: 4, values: [[flowerId]] });
rows.push(Object.values(second));
const duplicateWrites = writes.length;
assert.match(bind(reply.word, '').message, /несколько копий/);
assert.equal(writes.length, duplicateWrites);
rows.pop();

const originalWord = post('getDictionary').words[0];
const formatted = { ...second, pinyin: 'HUA1', translation: '  Цветок ' };
reply = post('updateWord', { originalWord, word: formatted });
assert.deepEqual(reply.word, { ...formatted, translation: 'Цветок', hskEntryId: flowerId });
assert.equal(writes.at(-1).values[0].length, 3);
assert.equal(rows[1][3], flowerId);
const changed = { ...second, pinyin: 'huá', translation: 'фамилия' };
reply = post('updateWord', { originalWord: reply.word, word: changed });
assert.deepEqual(reply.word, changed);
assert.equal(writes.at(-1).values[0].length, 4);
assert.equal(rows[1][3], '');
rows.splice(1, 1);
assert.match(bind(changed, flowerId).message, /удалена/);

const added = { char: '你', pinyin: 'nǐ', translation: '=литеральный текст </script>' };
reply = post('addWord', { word: added });
assert.deepEqual(reply.word, added);
assert.equal(writes.at(-1).values[0][2], "'" + added.translation);
assert.equal(post('addWord', { word: added }).status, 'duplicate');
const batch = post('addWords', { words: [first, second, second] });
assert.deepEqual(batch.entries.map(entry => entry.status), ['duplicate', 'added', 'duplicate']);
assert.deepEqual(post('getDictionary').words, [first, added, second]);

const weighing = { char: '称', pinyin: 'chēng', translation: 'взвешивать' };
const material = { char: '料', pinyin: 'liào', translation: 'материал' };
rows = [standardHeader, Object.values(weighing), Object.values(material)];
const advancedBindings = [
  { ...weighing, hskEntryId: 'hsk5-称-chēng' },
  { ...material, hskEntryId: 'hsk6-料-liào' }
];
for (const [index, { hskEntryId, ...word }] of advancedBindings.entries()) {
  reply = bind(word, hskEntryId);
  assert.equal(reply.status, 'hskBindingUpdated');
  assert.deepEqual(reply.word, advancedBindings[index]);
  assert.deepEqual(writes.at(-1), { row: index + 2, column: 4, values: [[hskEntryId]] });
}
assert.deepEqual(post('getDictionary').words, advancedBindings);
const advancedWrites = writes.length;
assert.match(bind(advancedBindings[1], 'hsk7-料-liào').message, /Некорректный ID/);
assert.equal(writes.length, advancedWrites);

rows = [['pinyin', 'translation', 'char'], [first.pinyin, first.translation, first.char]];
assert.deepEqual(post('getDictionary').words, [first]);
assert.equal(post('addWord', { word: second }).status, 'added');
assert.match(bind(first, id1).message, /заголовок hskEntryId/);
rows = [['char', 'pinyin', 'translation', 'comments'], [...Object.values(first), 'keep']];
assert.match(bind(first, id1).message, /Неверные заголовки/);
assert.equal(rows[1][3], 'keep');
lockAvailable = false;
assert.match(post('getDictionary').message, /Словарь сейчас занят/);
"""
        result = subprocess.run(
            ['node', '--input-type=module', '-'],
            input=js, cwd=ROOT, capture_output=True, encoding='utf-8', timeout=20,
        )
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == '__main__':
    unittest.main()
