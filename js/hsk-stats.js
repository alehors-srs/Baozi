import { makeElement, normalizeWordField, normalizeWordPinyin } from './utils.js';

const LEVELS = [1, 2, 3, 4];
const TONE_MARKS = ['', '\u0304', '\u0301', '\u030C', '\u0300'];
const PERCENT = new Intl.NumberFormat('ru', { style: 'percent', maximumFractionDigits: 1 });

function markTone(syllable, tone) {
  const mark = TONE_MARKS[tone];
  if (!mark) return syllable;
  const vowel = /a/u.exec(syllable) || /[eê]/u.exec(syllable) || /o(?=u)/u.exec(syllable) ||
    /[aeiouü](?!.*[aeiouü])/u.exec(syllable) || /[mn](?!.*[mn])/u.exec(syllable);
  if (!vowel) return syllable + tone;
  const afterVowel = vowel.index + 1;
  return syllable.slice(0, afterVowel) + mark + syllable.slice(afterVowel);
}

function normalizeHskPinyin(value) {
  return normalizeWordPinyin(value)
    .replace(/u:|v/gu, 'ü')
    .replace(/([a-züê]+)([0-5])/gu, (_, syllable, tone) => markTone(syllable, tone) + ' ')
    .normalize('NFD')
    // After j, q, x and y, standard pinyin writes ü as u.
    .replace(/([jqxy])u\u0308/gu, '$1u')
    // Preserve syllable boundaries before a, e and o (e.g. pi'ao and piao).
    .replace(/[\s'’‘ʼ·-]+([aeo])?/gu, (_, vowel, index) => vowel ? (index ? "'" : '') + vowel : '')
    .normalize('NFC');
}

function createHskCounter(reference) {
  const totals = new Map(LEVELS.map(level => [level, 0]));
  const byPair = new Map();
  const spellings = new Set();
  const ids = new Set();
  for (const entry of reference) {
    const { id, level, char, pinyin, variants = [] } = entry;
    if (!id || ids.has(id) || !totals.has(level)) throw new Error('Некорректная позиция HSK');
    ids.add(id);
    totals.set(level, totals.get(level) + 1);
    for (const variant of [{ char, pinyin }, ...variants]) {
      const spelling = normalizeWordField(variant.char ?? char);
      const reading = normalizeHskPinyin(variant.pinyin ?? pinyin);
      if (!spelling || !reading) throw new Error('В позиции HSK нет написания или чтения');
      const key = JSON.stringify([spelling, reading]);
      spellings.add(spelling);
      if (!byPair.has(key)) byPair.set(key, entry);
      else if (byPair.get(key) !== entry) byPair.set(key, null);
    }
  }
  if ([...totals.values()].includes(0)) throw new Error('В справочнике отсутствует уровень HSK');

  return words => {
    const learnedIds = new Set();
    const learnedByLevel = new Map(LEVELS.map(level => [level, 0]));
    const outside = new Set();
    const needsReview = new Set();
    for (const word of words) {
      const spelling = normalizeWordField(word.char);
      const key = JSON.stringify([spelling, normalizeHskPinyin(word.pinyin)]);
      const entry = byPair.get(key);
      if (entry) {
        if (learnedIds.has(entry.id)) continue;
        learnedIds.add(entry.id);
        learnedByLevel.set(entry.level, learnedByLevel.get(entry.level) + 1);
      } else {
        (spellings.has(spelling) ? needsReview : outside).add(key);
      }
    }
    return {
      total: learnedIds.size + outside.size + needsReview.size,
      levels: LEVELS.map(level => ({ level, learned: learnedByLevel.get(level), total: totals.get(level) })),
      outside: outside.size,
      needsReview: needsReview.size
    };
  };
}

function makeLevelRow({ level, learned, total }) {
  const label = 'HSK ' + level;
  const progress = makeElement('progress', 'hsk-progress');
  progress.max = total;
  progress.value = learned;
  progress.setAttribute('aria-label', label);
  const row = makeElement('li', 'hsk-level');
  row.append(
    makeElement('span', 'hsk-level-label', label),
    progress,
    makeElement('span', 'hsk-level-count', learned + ' из ' + total),
    makeElement('span', 'hsk-level-percent', PERCENT.format(learned / total))
  );
  return row;
}

async function loadHskReference(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Не удалось загрузить справочник HSK');
  return response.json();
}

function initializeHskStats(words, embeddedReference) {
  const section = document.getElementById('hsk-stats');
  const summary = document.getElementById('hsk-summary');
  const levels = document.getElementById('hsk-levels');
  const status = document.getElementById('hsk-status');
  const total = document.getElementById('hsk-total');
  const outside = document.getElementById('hsk-outside');
  const review = document.getElementById('hsk-review');
  let count;

  function refresh() {
    if (!count) return;
    const stats = count(words);
    total.textContent = stats.total;
    levels.replaceChildren(...stats.levels.map(makeLevelRow));
    outside.textContent = stats.outside;
    review.textContent = 'Требуют уточнения — ' + stats.needsReview;
    review.hidden = stats.needsReview === 0;
  }

  Promise.resolve(embeddedReference ?? loadHskReference(section.dataset.reference))
    .then(reference => {
      count = createHskCounter(reference);
      refresh();
      status.hidden = true;
      summary.hidden = false;
    })
    .catch(error => {
      console.warn('Статистика HSK недоступна:', error);
      status.textContent = 'Статистика HSK недоступна.';
    });

  return refresh;
}

export { createHskCounter, initializeHskStats };
