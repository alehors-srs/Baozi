const ANSWER_FEEDBACK_DELAY_MS = 1000;

function cleanWordField(value) {
  return String(value ?? '')
    .normalize('NFC')
    // Удаляем невидимые символы Unicode
    .replace(/[\u200B-\u200D\u2060\uFEFF\u00AD]/g, '')
    // Приводим пробелы к единому виду
    .replace(/\s+/g, ' ')
    .trim();
}

// Сравниваем записи независимо от регистра, лишних пробелов и формы Unicode.
function normalizeWordField(value) {
  return cleanWordField(value).toLowerCase();
}

// В словаре встречается старое написание тона breve (nĭ),
// а pinyin-pro может вернуть caron (nǐ). Для сравнения это один тон.
function normalizeWordPinyin(value) {
  return normalizeWordField(value)
    .replace(/ă/g, 'ǎ')
    .replace(/ĕ/g, 'ě')
    .replace(/ĭ/g, 'ǐ')
    .replace(/ŏ/g, 'ǒ')
    .replace(/ŭ/g, 'ǔ')
    .normalize('NFC');
}

function isExactWordMatch(a, b) {
  return !!a && !!b &&
    normalizeWordField(a.char) === normalizeWordField(b.char) &&
    normalizeWordPinyin(a.pinyin) === normalizeWordPinyin(b.pinyin) &&
    normalizeWordField(a.translation) === normalizeWordField(b.translation);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function normalize(s) {
  return s.trim().toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[\s,.!?;:。！？，]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function checkAnswer(user, correct) {
  const removeNotes = text => text.replace(/\([^()]*\)|（[^（）]*）/g, ' ');
  const u = normalize(removeNotes(user));
  if (!u) return false;
  const variants = removeNotes(correct).split(/[;,]/).map(v => normalize(v));
  return variants.some(v => v === u);
}

function normalizePinyin(s) {
  return s.trim().toLowerCase()
    .replace(/[āáǎà]/g, 'a')
    .replace(/[ēéěè]/g, 'e')
    .replace(/[īíǐì]/g, 'i')
    .replace(/[ōóǒò]/g, 'o')
    .replace(/[ūúǔù]/g, 'u')
    .replace(/[ǖǘǚǜü]/g, 'u')
    .replace(/[12345]/g, '')
    .replace(/[\s,.!?;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function checkPinyin(user, correct) {
  const u = normalizePinyin(user);
  if (!u) return false;
  const variants = correct.split(/[;,]/).map(v => normalizePinyin(v));
  return variants.some(v => v === u);
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

function validDictionaryWord(word) {
  return !!word && typeof word === 'object' && !Array.isArray(word) &&
    (word.hskEntryId === undefined || typeof word.hskEntryId === 'string') &&
    ['char', 'pinyin', 'translation'].every(field =>
      typeof word[field] === 'string' && normalizeWordField(word[field]).length > 0);
}

function uniqueDictionaryWords(words) {
  const keys = new Set();
  return words.filter(word => {
    const key = JSON.stringify([normalizeWordField(word.char), normalizeWordPinyin(word.pinyin), normalizeWordField(word.translation)]);
    if (keys.has(key)) return false;
    keys.add(key);
    return true;
  });
}

export { ANSWER_FEEDBACK_DELAY_MS, cleanWordField, normalizeWordField, normalizeWordPinyin, isExactWordMatch, shuffle, normalize, checkAnswer, normalizePinyin, checkPinyin, makeElement, validDictionaryWord, uniqueDictionaryWords };
