// Общий обработчик словаря для Baozi и Chinese Quiz.
const SITE_ORIGIN = 'https://alehors-srs.github.io';
const WORD_FIELDS = ['char', 'pinyin', 'translation'];
const HSK_FIELD = 'hskEntryId';

function getDictionarySheet_() {
  const spreadsheetId = PropertiesService.getScriptProperties().getProperty('SPREADSHEET_ID')?.trim();
  if (!spreadsheetId) throw publicError_('Укажите SPREADSHEET_ID в свойствах скрипта.');
  return SpreadsheetApp.openById(spreadsheetId).getSheetByName('words');
}

function doGet() {
  return HtmlService.createHtmlOutput('Сервис словаря готов. Добавление и редактирование слов доступны на сайте.');
}

function doPost(e) {
  let requestId = '';
  let result;
  try {
    const raw = e && e.parameter && e.parameter.payload;
    if (typeof raw !== 'string' || raw.length > 750000) throw new Error('Неверный формат запроса.');
    const request = JSON.parse(raw);
    if (raw.length > 32000 && request?.action !== 'addWords') throw new Error('Неверный формат запроса.');
    if (typeof request?.requestId !== 'string' || !/^[a-f0-9]{32}$/.test(request.requestId)) {
      throw new Error('Неверный идентификатор запроса.');
    }
    requestId = request.requestId;
    switch (request.action) {
      case 'getDictionary':
        result = withDictionaryLock_(getDictionary_);
        break;
      case 'addWord':
        result = withDictionaryLock_(sheet => addWordToSheet_(sheet, request.word));
        break;
      case 'addWords':
        result = withDictionaryLock_(sheet => addWordsToSheet_(sheet, request.words));
        break;
      case 'updateWord':
        result = withDictionaryLock_(sheet => updateWordInSheet_(sheet, request.originalWord, request.word));
        break;
      case 'setHskBinding':
        result = withDictionaryLock_(sheet => setHskBinding_(sheet, request.originalWord, request.word?.hskEntryId));
        break;
      default:
        throw new Error('Неизвестная операция.');
    }
  } catch (error) {
    console.error(error);
    result = {
      status: 'error',
      message: error.baoziPublic ? error.message
        : 'Не удалось обработать запрос. Проверьте настройку Apps Script и повторите отправку.'
    };
  }
  return replyToSite_(Object.assign({ type: 'baozi-sheets-result', requestId }, result));
}

function replyToSite_(result) {
  const data = JSON.stringify(result).replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
  const origin = JSON.stringify(SITE_ORIGIN);
  return HtmlService.createHtmlOutput('<!doctype html><meta charset="utf-8"><script>' +
    'window.top.postMessage(' + data + ', ' + origin + ');' +
    '</script>')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function publicError_(message) {
  const error = new Error(message);
  error.baoziPublic = true;
  return error;
}

function withDictionaryLock_(action) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw publicError_('Словарь сейчас занят. Повторите запрос позже.');
  try {
    const sheet = getDictionarySheet_();
    if (!sheet) throw publicError_('Лист words не найден. Проверьте название листа.');
    return action(sheet);
  } finally {
    lock.releaseLock();
  }
}

function cleanWordField_(value) {
  return value.normalize('NFC').replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
    .replace(/\s+/g, ' ').trim();
}

function normalizeWordField_(value) {
  return cleanWordField_(String(value ?? '')).toLowerCase();
}

function normalizeWordPinyin_(value) {
  return normalizeWordField_(value).replace(/ă/g, 'ǎ').replace(/ĕ/g, 'ě')
    .replace(/ĭ/g, 'ǐ').replace(/ŏ/g, 'ǒ').replace(/ŭ/g, 'ǔ').normalize('NFC');
}

// Keep this normalization aligned with js/hsk-stats.js.
function normalizeHskPinyin_(value) {
  const toneMarks = ['', '\u0304', '\u0301', '\u030C', '\u0300'];
  return normalizeWordPinyin_(value)
    .replace(/u:|v/gu, 'ü')
    .replace(/([a-züê]+)([0-5])/gu, (_, syllable, tone) => {
      const mark = toneMarks[tone];
      if (!mark) return syllable + ' ';
      const vowel = /a/u.exec(syllable) || /[eê]/u.exec(syllable) || /o(?=u)/u.exec(syllable) ||
        /[aeiouü](?!.*[aeiouü])/u.exec(syllable) || /[mn](?!.*[mn])/u.exec(syllable);
      if (!vowel) return syllable + tone + ' ';
      const index = vowel.index + 1;
      return syllable.slice(0, index) + mark + syllable.slice(index) + ' ';
    })
    .normalize('NFD')
    .replace(/([jqxy])u\u0308/gu, '$1u')
    .replace(/[\s'’‘ʼ·-]+([aeo])?/gu, (_, vowel, index) => vowel ? (index ? "'" : '') + vowel : '')
    .normalize('NFC');
}

function dictionaryWordKey_(word) {
  return JSON.stringify([
    normalizeWordField_(word.char), normalizeWordPinyin_(word.pinyin), normalizeWordField_(word.translation)
  ]);
}

function sameWordContent_(a, b) {
  return normalizeWordField_(a.char) === normalizeWordField_(b.char) &&
    normalizeHskPinyin_(a.pinyin) === normalizeHskPinyin_(b.pinyin) &&
    normalizeWordField_(a.translation) === normalizeWordField_(b.translation);
}

function validateWord_(source) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) {
    throw publicError_('Передайте иероглиф, пиньинь и перевод.');
  }
  const limits = { char: 100, pinyin: 300, translation: 2000 };
  const word = {};
  for (const field of WORD_FIELDS) {
    if (typeof source[field] !== 'string' || source[field].length > limits[field]) {
      throw publicError_('Неверное или слишком длинное поле: ' + field);
    }
    word[field] = cleanWordField_(source[field]);
    if (!word[field]) throw publicError_('Заполните все три поля.');
  }
  return word;
}

function readWord_(row, headers) {
  const word = Object.fromEntries(WORD_FIELDS.map(field => [field, cleanWordField_(row[headers.indexOf(field)])]));
  const id = headers.length === 4 ? row[3].trim() : '';
  if (id) word.hskEntryId = id;
  return word;
}

function readDictionaryRows_(sheet) {
  const height = sheet.getLastRow();
  const width = sheet.getLastColumn();
  if (height < 1 || (width !== 3 && width !== 4)) {
    throw publicError_('Проверьте колонки листа words: char, pinyin, translation и, при наличии, hskEntryId в D.');
  }
  const [header, ...values] = sheet.getRange(1, 1, height, width).getDisplayValues();
  const headers = header.map(value => value.replace(/^\uFEFF/, '').trim());
  if (WORD_FIELDS.some(field => !headers.slice(0, 3).includes(field)) ||
      (width === 4 && headers[3] !== HSK_FIELD)) {
    throw publicError_('Неверные заголовки листа words. Для привязок HSK в D1 требуется hskEntryId.');
  }
  const rows = values.map((row, index) => ({ number: index + 2, word: readWord_(row, headers) }));
  return { headers, rows, height };
}

function validatedRowWord_(source) {
  const word = validateWord_(source);
  if (source.hskEntryId) word.hskEntryId = source.hskEntryId;
  return word;
}

function getDictionary_(sheet) {
  const { rows } = readDictionaryRows_(sheet);
  const words = [];
  const seen = new Set();
  for (const row of rows) {
    if (WORD_FIELDS.every(field => !row.word[field])) continue;
    const word = validatedRowWord_(row.word);
    const key = dictionaryWordKey_(word);
    if (!seen.has(key)) {
      words.push(word);
      seen.add(key);
    }
  }
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(words), Utilities.Charset.UTF_8);
  const version = digest.map(value => (value & 255).toString(16).padStart(2, '0')).join('');
  return { status: 'dictionary', version, words };
}

function wordCells_(word, headers) {
  // The leading apostrophe stores the input as literal text, including a leading '='.
  return headers.slice(0, 3).map(field => "'" + word[field]);
}

function appendWordRows_(sheet, height, rows) {
  const extra = height + rows.length - sheet.getMaxRows();
  if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(), extra);
  const range = sheet.getRange(height + 1, 1, rows.length, 3);
  range.setNumberFormat('@');
  range.setValues(rows);
  SpreadsheetApp.flush();
}

function addWordToSheet_(sheet, source) {
  const word = validateWord_(source);
  const { headers, rows, height } = readDictionaryRows_(sheet);
  const key = dictionaryWordKey_(word);
  const existing = rows.find(row => dictionaryWordKey_(row.word) === key);
  if (existing) return { status: 'duplicate', word: validatedRowWord_(existing.word), row: existing.number };
  appendWordRows_(sheet, height, [wordCells_(word, headers)]);
  return { status: 'added', word, row: height + 1 };
}

function addWordsToSheet_(sheet, source) {
  if (!Array.isArray(source) || source.length < 1 || source.length > 50) {
    throw publicError_('Передайте список от 1 до 50 слов.');
  }
  const words = source.map(validateWord_);
  const { headers, rows, height } = readDictionaryRows_(sheet);
  const seen = new Map();
  for (const { word } of rows) {
    const key = dictionaryWordKey_(word);
    if (!seen.has(key)) seen.set(key, word);
  }
  const toAppend = [];
  const entries = words.map(word => {
    const key = dictionaryWordKey_(word);
    if (seen.has(key)) return { status: 'duplicate', word: seen.get(key) };
    seen.set(key, word);
    toAppend.push(wordCells_(word, headers));
    return { status: 'added', word };
  });
  if (toAppend.length) appendWordRows_(sheet, height, toAppend);
  return { status: 'batch', entries };
}

function findCurrentRow_(sheet, { rows, headers }, originalWord) {
  const key = dictionaryWordKey_(originalWord);
  const matches = rows.filter(row => dictionaryWordKey_(row.word) === key);
  if (matches.length > 1) {
    throw publicError_('В Google Sheets есть несколько копий этого слова. Устраните дубли в таблице и повторите сохранение.');
  }
  const target = matches[0];
  if (target) {
    const [current] = sheet.getRange(target.number, 1, 1, headers.length).getDisplayValues();
    const word = readWord_(current, headers);
    if (WORD_FIELDS.every(field => word[field] === originalWord[field])) return { number: target.number, word };
  }
  throw publicError_('Запись в Google Sheets изменилась или удалена. Закройте форму и откройте актуальную запись.');
}

function updateWordInSheet_(sheet, originalSource, source) {
  const originalWord = validateWord_(originalSource);
  const word = validateWord_(source);
  const data = readDictionaryRows_(sheet);
  const target = findCurrentRow_(sheet, data, originalWord);
  const key = dictionaryWordKey_(word);
  if (data.rows.some(row => row.number !== target.number && dictionaryWordKey_(row.word) === key)) {
    throw publicError_('В Google Sheets уже есть запись с таким иероглифом, пиньинем и переводом.');
  }
  const hskEntryId = target.word.hskEntryId;
  const clearBinding = hskEntryId && !sameWordContent_(target.word, word);
  if (WORD_FIELDS.some(field => target.word[field] !== word[field])) {
    const cells = wordCells_(word, data.headers);
    if (clearBinding) cells.push('');
    sheet.getRange(target.number, 1, 1, cells.length).setValues([cells]);
    SpreadsheetApp.flush();
  }
  if (hskEntryId && !clearBinding) word.hskEntryId = hskEntryId;
  return { status: 'updated', word, row: target.number };
}

function setHskBinding_(sheet, originalSource, hskEntryId) {
  const originalWord = validateWord_(originalSource);
  if (typeof hskEntryId !== 'string' ||
      (hskEntryId !== '' && !/^hsk[1-4]-[^\s\u0000-\u001f]{1,250}$/u.test(hskEntryId))) {
    throw publicError_('Некорректный ID позиции HSK.');
  }
  const data = readDictionaryRows_(sheet);
  if (data.headers.length !== 4) throw publicError_('В листе words для привязок HSK нужен заголовок hskEntryId в D1.');
  const target = findCurrentRow_(sheet, data, originalWord);
  const currentId = target.word.hskEntryId ?? '';
  if (currentId !== hskEntryId) {
    if (currentId !== (originalSource.hskEntryId ?? '')) {
      throw publicError_('Привязка в Google Sheets уже изменилась. Закройте форму и откройте актуальную запись.');
    }
    const cell = sheet.getRange(target.number, 4, 1, 1);
    if (hskEntryId) cell.setValue(hskEntryId);
    else cell.clearContent();
    SpreadsheetApp.flush();
  }
  return { status: 'hskBindingUpdated', word: { ...target.word, hskEntryId }, row: target.number };
}
