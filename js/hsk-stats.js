import { makeElement, normalizeWordField, normalizeWordPinyin } from './utils.js';

const LEVELS = [1, 2, 3, 4, 5, 6];
const TONE_MARKS = ['', '\u0304', '\u0301', '\u030C', '\u0300'];
const PERCENT = new Intl.NumberFormat('ru', { style: 'percent', maximumFractionDigits: 1 });

function outsideLabel(count) {
  return 'Вне словаря HSK — ' + count;
}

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
  const readingsBySpelling = new Map();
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
      if (!readingsBySpelling.has(spelling)) readingsBySpelling.set(spelling, new Map());
      const readings = readingsBySpelling.get(spelling);
      if (!readings.has(reading)) readings.set(reading, variant.pinyin ?? pinyin);
      if (!byPair.has(key)) byPair.set(key, new Map());
      byPair.get(key).set(id, entry);
    }
  }
  if ([...totals.values()].includes(0)) throw new Error('В справочнике отсутствует уровень HSK');

  function match(word) {
    const spelling = normalizeWordField(word.char);
    const key = JSON.stringify([spelling, normalizeHskPinyin(word.pinyin)]);
    const candidates = byPair.get(key);
    return {
      key,
      entry: candidates?.size === 1 ? candidates.values().next().value : candidates?.get(word.hskEntryId),
      candidates: [...(candidates?.values() ?? [])],
      readings: [...(readingsBySpelling.get(spelling)?.values() ?? [])]
    };
  }

  function count(words) {
    const matchesByLevel = new Map(LEVELS.map(level => [level, new Map()]));
    const outsideWords = new Map();
    const review = [];
    const reviewPairs = new Set();
    for (const word of words) {
      const { key, entry, candidates, readings } = match(word);
      if (entry) {
        const matches = matchesByLevel.get(entry.level);
        if (!matches.has(entry.id)) matches.set(entry.id, []);
        matches.get(entry.id).push(word);
      } else if (readings.length) {
        review.push({ word, candidates, readings });
        reviewPairs.add(key);
      } else {
        if (!outsideWords.has(key)) outsideWords.set(key, []);
        outsideWords.get(key).push(word);
      }
    }
    const levels = LEVELS.map(level => ({
      level,
      learned: matchesByLevel.get(level).size,
      total: totals.get(level)
    }));
    return {
      total: levels.reduce((sum, { learned }) => sum + learned, outsideWords.size + reviewPairs.size),
      levels,
      matchesByLevel,
      outside: outsideWords.size,
      outsideWords,
      needsReview: review.length,
      review
    };
  }
  return Object.assign(count, { match });
}

function makeLevelRow({ level, learned, total }, openLevel) {
  const label = 'HSK ' + level;
  const button = makeElement('button', 'hsk-level-button', label);
  button.id = 'hsk-level-button-' + level;
  button.type = 'button';
  button.setAttribute('aria-haspopup', 'dialog');
  button.addEventListener('click', () => openLevel(level, button.id));
  const progress = makeElement('progress', 'hsk-progress');
  progress.max = total;
  progress.value = learned;
  progress.setAttribute('aria-label', label);
  const row = makeElement('li', 'hsk-level');
  row.append(
    button,
    progress,
    makeElement('span', 'hsk-level-count', learned + ' из ' + total),
    makeElement('span', 'hsk-level-percent', PERCENT.format(learned / total))
  );
  return row;
}

function makeWordHeading(word) {
  const heading = makeElement('h3', 'hsk-word-title');
  const char = makeElement('span', 'hsk-word-char', word.char);
  char.lang = 'zh-Hans';
  heading.append(char, makeElement('span', '', word.pinyin));
  return heading;
}

function makeLevelCard(words, headingWords = words) {
  const card = makeElement('article', 'hsk-word');
  const forms = new Map();
  for (const word of headingWords) forms.set(JSON.stringify([word.char, word.pinyin]), word);
  for (const word of forms.values()) card.append(makeWordHeading(word));
  const translations = new Set(words.map(word => word.translation).filter(Boolean));
  for (const translation of translations) card.append(makeElement('div', '', translation));
  return card;
}

function initializeHskLevelDialog() {
  const dialog = document.getElementById('hsk-level-dialog');
  const title = document.getElementById('hsk-level-dialog-title');
  const list = document.getElementById('hsk-level-dialog-words');
  let selectedLevel;
  let openerId;
  let stats;
  let backdropPointerId = null;

  function render() {
    const outside = selectedLevel === null;
    const matches = outside ? stats.outsideWords : stats.matchesByLevel.get(selectedLevel);
    let emptyMessage;
    if (outside) {
      title.textContent = outsideLabel(stats.outside);
      list.setAttribute('aria-label', 'Слова вне словаря HSK');
      emptyMessage = 'В вашем словаре нет слов вне HSK';
    } else {
      const { learned, total } = stats.levels.find(({ level }) => level === selectedLevel);
      title.textContent = `HSK ${selectedLevel} — ${learned} из ${total}`;
      list.setAttribute('aria-label', 'Слова уровня HSK');
      emptyMessage = 'В вашем словаре пока нет слов этого уровня';
    }
    list.replaceChildren(...(matches.size
      ? Array.from(matches.values(), words => makeLevelCard(words, outside ? [words[0]] : words))
      : [makeElement('p', '', emptyMessage)]));
  }

  function isBackdrop(event) {
    if (event.target !== dialog) return false;
    const { left, right, top, bottom } = dialog.getBoundingClientRect();
    return event.clientX < left || event.clientX >= right ||
      event.clientY < top || event.clientY >= bottom;
  }

  dialog.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0) {
      backdropPointerId = isBackdrop(event) ? event.pointerId : null;
    }
  });
  dialog.addEventListener('pointerup', event => {
    if (event.pointerId !== backdropPointerId) return;
    backdropPointerId = null;
    if (isBackdrop(event)) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) document.getElementById(openerId)?.focus();
  });
  return {
    refresh(nextStats) {
      stats = nextStats;
      if (dialog.open) render();
    },
    open(level, buttonId) {
      selectedLevel = level;
      openerId = buttonId;
      backdropPointerId = null;
      render();
      dialog.showModal();
      list.scrollTop = 0;
    }
  };
}

async function loadHskReference(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Не удалось загрузить справочник HSK');
  return response.json();
}

function initializeHskStats(words, embeddedReference, actions) {
  const section = document.getElementById('hsk-stats');
  const summary = document.getElementById('hsk-summary');
  const levels = document.getElementById('hsk-levels');
  const status = document.getElementById('hsk-status');
  const outside = document.getElementById('hsk-outside');
  const review = document.getElementById('hsk-review');
  let count;
  const chooser = actions && initializeHskChooser(review, actions, word => count?.match(word));
  const levelDialog = initializeHskLevelDialog();
  outside.addEventListener('click', () => levelDialog.open(null, outside.id));

  function refresh() {
    if (!count) return;
    const stats = count(words);
    levels.replaceChildren(...stats.levels.map(level => makeLevelRow(level, levelDialog.open)));
    levelDialog.refresh(stats);
    outside.textContent = outsideLabel(stats.outside);
    review.textContent = 'Требуют уточнения — ' + stats.needsReview;
    review.hidden = stats.needsReview === 0;
    chooser?.refresh(stats.review);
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

  return Object.assign(refresh, { openBinding: chooser?.openBinding });
}

function initializeHskChooser(reviewButton, { canEdit, editWord, saveBinding }, match) {
  const dialog = document.getElementById('hsk-dialog');
  const title = document.getElementById('hsk-dialog-title');
  const list = document.getElementById('hsk-dialog-words');
  const closeButton = dialog.querySelector('button');
  const cards = new Map();
  const failedCards = new Map();
  let review = [];
  let editing = null;
  let saving = false;
  let nextGroup = 0;

  function wordKey(word) {
    return JSON.stringify([word.char, word.pinyin, word.translation]);
  }

  function makeCard({ word, candidates, readings }) {
    const card = makeElement('article', 'hsk-word');
    card.append(makeWordHeading(word), makeElement('div', '', word.translation));
    const shared = canEdit(word);
    if (!candidates.length && readings.length) {
      card.append(makeElement('p', '', 'Проверьте пиньинь. Чтения HSK — ' + readings.join(', ')));
      if (shared) {
        const edit = makeElement('button', 'add-confirm-btn', 'Редактировать слово');
        edit.type = 'button';
        edit.addEventListener('click', () => {
          dialog.close();
          editWord(word);
        });
        card.append(edit);
      }
    }

    const form = makeElement('form', '');
    const controls = makeElement('div', 'hsk-choice-actions');
    const status = makeElement('div', 'add-status');
    status.setAttribute('role', 'status');
    if (candidates.length) {
      const options = makeElement('fieldset', 'hsk-choice-list');
      options.append(makeElement('legend', '', 'Позиция HSK'));
      const group = 'hsk-entry-' + ++nextGroup;
      for (const [index, entry] of candidates.entries()) {
        const label = makeElement('label', 'hsk-choice');
        const radio = document.createElement('input');
        radio.type = 'radio';
        radio.name = group;
        radio.value = entry.id;
        radio.checked = entry.id === word.hskEntryId;
        radio.disabled = !shared;
        const fallback = candidates.some(other => other !== entry && other.level === entry.level)
          ? ' · позиция ' + (index + 1)
          : '';
        label.append(radio, makeElement('span', '', 'HSK ' + entry.level + (entry.hintRu ? ' · ' + entry.hintRu : fallback)));
        options.append(label);
      }
      form.append(options);
      if (shared) {
        const save = makeElement('button', 'add-confirm-btn', 'Сохранить');
        save.type = 'submit';
        save.disabled = !word.hskEntryId || !candidates.some(entry => entry.id === word.hskEntryId);
        form.addEventListener('change', () => { save.disabled = false; });
        form.addEventListener('submit', event => {
          event.preventDefault();
          const selected = options.querySelector('input:checked');
          if (selected) void submitBinding(word, selected.value, card, status);
        });
        controls.append(save);
      }
    }
    if (shared && editing && word.hskEntryId) {
      const reset = makeElement('button', 'add-cancel-btn', 'Сбросить привязку');
      reset.type = 'button';
      reset.addEventListener('click', () => { void submitBinding(word, '', card, status); });
      controls.append(reset);
    }
    if (!shared) status.textContent = 'Для изменения добавьте запись в общий словарь.';
    form.append(controls, status);
    card.append(form);
    return card;
  }

  function render() {
    if (!dialog.open || saving) return;
    const items = editing ? [editing] : review;
    const remaining = new Set();
    const visibleWords = new Set();
    const next = items.map(item => {
      const { word } = item;
      const identity = wordKey(word);
      visibleWords.add(identity);
      if (failedCards.has(identity)) return failedCards.get(identity);
      const key = JSON.stringify([identity, word.hskEntryId ?? '', canEdit(word)]);
      remaining.add(key);
      if (!cards.has(key)) cards.set(key, makeCard(item));
      return cards.get(key);
    });
    for (const [identity, card] of failedCards) {
      if (!visibleWords.has(identity)) next.push(card);
    }
    for (const key of cards.keys()) {
      if (!remaining.has(key)) cards.delete(key);
    }
    if (!next.length) {
      if (!list.firstChild || list.firstChild.tagName !== 'P') {
        list.replaceChildren(makeElement('p', '', 'Все записи уточнены.'));
      }
    } else if (next.length !== list.children.length || next.some((card, index) => list.children[index] !== card)) {
      list.replaceChildren(...next);
    }
  }

  async function submitBinding(word, id, card, status) {
    if (saving) return;
    saving = true;
    const controls = [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled)')];
    controls.forEach(control => { control.disabled = true; });
    status.className = 'add-status loading';
    status.textContent = 'Сохраняю в Google Sheets…';
    let confirmed = false;
    try {
      await saveBinding(word, id);
      failedCards.delete(wordKey(word));
      confirmed = true;
    } catch (error) {
      failedCards.set(wordKey(word), card);
      status.className = 'add-status error';
      status.textContent = error.message || 'Не удалось сохранить привязку. Повторите попытку.';
    } finally {
      saving = false;
      controls.forEach(control => { control.disabled = false; });
      if (confirmed && editing) dialog.close();
      if (confirmed) {
        render();
        if (!card.isConnected && dialog.open) closeButton.focus();
      }
    }
  }

  function open(item) {
    if (dialog.open) return;
    editing = item;
    cards.clear();
    failedCards.clear();
    list.replaceChildren();
    title.textContent = item ? 'Изменить привязку HSK' : 'Требуют уточнения';
    dialog.showModal();
    render();
  }

  reviewButton.addEventListener('click', () => open(null));
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  return {
    refresh(items) {
      review = items;
      render();
    },
    openBinding(word) {
      const candidates = match(word);
      if (candidates) open({ word, ...candidates });
    }
  };
}

export { normalizeHskPinyin, createHskCounter, initializeHskStats };
