import { cleanWordField, isExactWordMatch, makeElement, normalize, normalizePinyin, normalizeWordField, normalizeWordPinyin, uniqueDictionaryWords, validDictionaryWord } from './utils.js';
import { makeSpeakButton } from './speech.js';

function translationIncludesNumber(translation, number) {
  let depth = 0;
  for (const [token] of translation.matchAll(/\d+|[()（）]/g)) {
    if (token === '(' || token === '（') {
      depth++;
    } else if (token === ')' || token === '）') {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && token === number) {
      return true;
    }
  }
  return false;
}

function initializeDictionaryUI({ store, requestSheets, sendWordToSheets, fetchWordOptions, openHskBinding }) {
  const dictionary = store.words;

  function searchDictionary(query) {
    const trimmedQuery = query.trim();
    if (!trimmedQuery) return dictionary;

    const isNumeric = /^\d+$/.test(trimmedQuery);
    const q = trimmedQuery.toLowerCase();
    const results = [];
    const seen = new Set();

    dictionary.forEach(item => {
      const match = isNumeric
        ? item.translation && translationIncludesNumber(item.translation, trimmedQuery)
        : (item.char && item.char.includes(trimmedQuery)) ||
          (item.pinyin && (normalizePinyin(item.pinyin).includes(normalizePinyin(q)) ||
            item.pinyin.toLowerCase().includes(q))) ||
          (item.translation && normalize(item.translation).includes(normalize(q)));

      if (match) {
        const key = item.char + '|' + item.pinyin + '|' + item.translation;
        if (!seen.has(key)) {
          seen.add(key);
          results.push(item);
        }
      }
    });

    return results;
  }

  const dictSearch = document.getElementById('dict-search');
  const dictResults = document.getElementById('dict-results');
  const dictEditStatus = document.getElementById('dict-edit-status');
  let wordEditor = null;

  function renderDictResults(results, focusWord, edit = false) {
    if (wordEditor) return;
    const container = document.getElementById('dict-results');
    if (results.length === 0) {
      container.innerHTML = '<div class="dict-empty">Ничего не найдено. Попробуйте другой запрос.</div>';
      if (focusWord) dictSearch.focus({ preventScroll: true });
      return;
    }
    container.innerHTML = '';
    const sharedWords = store.sharedEntries();
    let focusButton;
    let editCard;
    results.forEach(item => {
      const div = document.createElement('div');
      div.className = 'dict-item';
      const info = makeElement('div', 'dict-info');
      info.append(
        makeElement('div', 'dict-pinyin', item.pinyin || '—'),
        makeElement('div', 'dict-translation', item.translation)
      );
      div.append(
        makeElement('div', 'dict-char', item.char),
        makeSpeakButton(item.char, 'speak-btn-sm'),
        info
      );
      if (sharedWords.has(item)) {
        div.classList.add('dict-item-editable');
        const editButton = makeElement('button', 'dict-edit-btn', '✎');
        editButton.type = 'button';
        editButton.title = 'Редактировать слово';
        editButton.setAttribute('aria-label', 'Редактировать слово ' + item.char);
        editButton.addEventListener('click', () => openWordEditor(div, item));
        const actions = makeElement('div', 'dict-word-actions');
        actions.append(editButton);
        if (item.hskEntryId) {
          const bindingButton = makeElement('button', 'dict-edit-btn', '↔');
          bindingButton.type = 'button';
          bindingButton.title = 'Изменить привязку HSK';
          bindingButton.setAttribute('aria-label', 'Изменить привязку HSK для ' + item.char);
          bindingButton.setAttribute('aria-haspopup', 'dialog');
          bindingButton.addEventListener('click', () => openHskBinding(item));
          actions.append(bindingButton);
        }
        div.append(actions);
        if (focusWord && isExactWordMatch(item, focusWord)) {
          focusButton = editButton;
          editCard = { card: div, item };
        }
      }
      container.appendChild(div);
    });
    if (edit && editCard) openWordEditor(editCard.card, editCard.item, 'pinyin');
    else if (focusWord) (focusButton || dictSearch).focus({ preventScroll: true });
  }

  dictSearch.addEventListener('input', (e) => {
    const results = searchDictionary(e.target.value);
    if (document.activeElement === dictSearch) {
      const viewport = window.visualViewport;
      const scrollY = window.scrollY;
      // Keep both viewport bottoms reachable when the keyboard reduces the visual viewport.
      const layoutBottom = scrollY > 0 ? scrollY + document.documentElement.clientHeight : 0;
      const visualBottom = viewport?.pageTop > 0 ? viewport.pageTop + viewport.height : 0;
      const resultsTop = dictResults.getBoundingClientRect().top + scrollY;
      // The results end the page, with only the body's bottom padding below them.
      const bottomPadding = parseFloat(getComputedStyle(document.body).paddingBottom);
      const minHeight = Math.ceil(Math.max(layoutBottom, visualBottom) - resultsTop - bottomPadding);
      dictResults.style.minHeight = minHeight > 0 ? `${minHeight}px` : '';
    }
    renderDictResults(results);
  });

  dictSearch.addEventListener('blur', () => {
    dictResults.style.minHeight = '';
  });

  function openWordEditor(card, originalWord, focusField = 'char') {
    if (wordEditor) return;
    const editor = { saving: false };
    wordEditor = editor;
    dictSearch.readOnly = true;
    dictEditStatus.textContent = '';
    const results = document.getElementById('dict-results');
    results.querySelectorAll('.dict-edit-btn').forEach(button => { button.disabled = true; });

    const form = makeElement('form', 'dict-edit-form');
    const inputs = {};
    for (const [key, title, maxLength] of [
      ['char', 'Иероглиф', 100],
      ['pinyin', 'Пиньинь', 300],
      ['translation', 'Перевод', 2000]
    ]) {
      const label = makeElement('label', 'dict-edit-field');
      const input = document.createElement(key === 'translation' ? 'textarea' : 'input');
      input.value = originalWord[key];
      input.required = true;
      input.maxLength = maxLength;
      if (key === 'translation') input.rows = 2;
      inputs[key] = input;
      label.append(makeElement('span', '', title), input);
      form.append(label);
    }

    const status = makeElement('div', 'add-status dict-edit-feedback');
    status.setAttribute('role', 'status');
    const actions = makeElement('div', 'add-word-actions');
    const save = makeElement('button', 'add-confirm-btn', 'Сохранить');
    save.type = 'submit';
    const cancel = makeElement('button', 'add-cancel-btn', 'Отмена');
    cancel.type = 'button';
    actions.append(save, cancel);
    form.append(actions, status);
    card.replaceChildren(form);
    inputs[focusField].focus({ preventScroll: true });

    const close = () => {
      wordEditor = null;
      dictSearch.readOnly = false;
    };
    cancel.addEventListener('click', () => {
      if (editor.saving) return;
      close();
      renderDictResults(searchDictionary(dictSearch.value), originalWord);
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (editor.saving) return;
      if (store.isAdding()) {
        status.className = 'add-status dict-edit-feedback error';
        status.textContent = 'Дождитесь завершения добавления слова и повторите сохранение.';
        return;
      }
      const word = Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, cleanWordField(input.value)]));
      if (!validDictionaryWord(word)) {
        status.className = 'add-status dict-edit-feedback error';
        status.textContent = 'Заполните иероглиф, пиньинь и перевод.';
        return;
      }

      editor.saving = true;
      store.beginMutation('edit');
      const controls = [...Object.values(inputs), save, cancel];
      controls.forEach(control => { control.disabled = true; });
      status.className = 'add-status dict-edit-feedback loading';
      status.textContent = 'Сохраняю в Google Sheets…';
      try {
        const result = await requestSheets('updateWord', word, originalWord);
        const cached = store.replaceConfirmedSharedWord(originalWord, result.word);
        close();
        store.rebuildWorkingDictionary(result.word);
        dictEditStatus.textContent = cached
          ? 'Изменения сохранены в Google Sheets.'
          : 'Изменения сохранены в Google Sheets. Локальную копию обновить не удалось.';
      } catch (error) {
        status.className = 'add-status dict-edit-feedback error';
        status.textContent = error.message || 'Не удалось подтвердить сохранение в Google Sheets.';
      } finally {
        editor.saving = false;
        controls.forEach(control => { control.disabled = false; });
        store.finishMutation();
      }
    });
  }


  // === ADD WORD TO DICTIONARY ===

  const addCharInput = document.getElementById('add-char');
  const addLookupBtn = document.getElementById('add-lookup-btn');
  const addPreview = document.getElementById('add-word-preview');
  const addCharOptions = document.getElementById('add-char-options');
  const addPinyinInput = document.getElementById('add-pinyin');
  const addTranslationInput = document.getElementById('add-translation');
  const addConfirmBtn = document.getElementById('add-confirm-btn');
  const addCancelBtn = document.getElementById('add-cancel-btn');
  const addStatus = document.getElementById('add-status');
  const addWordMatches = document.getElementById('add-word-matches');
  const addWordMatchesList = document.getElementById('add-word-matches-list');
  let lookupController = null;

  function updateAddWordMatches() {
    const char = normalizeWordField(addCharInput.value);
    const pinyin = normalizeWordPinyin(addPinyinInput.value).replace(/\s+/g, '');
    const translations = new Set();
    const entries = [];

    if (addPreview.style.display === 'flex' && char && pinyin) {
      for (const word of dictionary) {
        if (normalizeWordField(word.char) !== char ||
            normalizeWordPinyin(word.pinyin).replace(/\s+/g, '') !== pinyin) continue;

        const translation = normalizeWordField(word.translation);
        if (translations.has(translation)) continue;
        translations.add(translation);

        const item = document.createElement('li');
        item.textContent = word.translation;
        entries.push(item);
      }
    }

    addWordMatchesList.replaceChildren(...entries);
    addWordMatches.hidden = entries.length === 0;
  }

  function setAddWordPreviewVisible(visible) {
    addPreview.style.display = visible ? 'flex' : 'none';
    updateAddWordMatches();
  }

  addCharInput.addEventListener('input', () => {
    addCharOptions.style.display = 'none';
    updateAddWordMatches();
  });
  addPinyinInput.addEventListener('input', updateAddWordMatches);

  addLookupBtn.addEventListener('click', lookupWord);
  addCharInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); lookupWord(); }
  });

  addCancelBtn.addEventListener('click', () => {
    lookupController?.abort();
    setAddWordPreviewVisible(false);
    addCharOptions.style.display = 'none';
    addCharOptions.innerHTML = '';
    addCharInput.value = '';
    addPinyinInput.value = '';
    addTranslationInput.value = '';
    addStatus.textContent = '';
    addStatus.className = 'add-status';
  });

  addConfirmBtn.addEventListener('click', confirmAddWord);

  async function lookupWord() {
    if (addLookupBtn.disabled) return;
    const charVal = addCharInput.value.trim();
    if (!charVal) {
      addStatus.textContent = 'Введите иероглиф или русское слово';
      addStatus.className = 'add-status error';
      setAddWordPreviewVisible(false);
      addCharOptions.style.display = 'none';
      addCharOptions.innerHTML = '';
      return;
    }

    const isChineseInput = /\p{Script=Han}/u.test(charVal);
    const direction = isChineseInput ? 'zh-ru' : 'ru-zh';

    setAddWordPreviewVisible(false);
    addCharOptions.style.display = 'none';
    addCharOptions.replaceChildren();
    addStatus.textContent = '';
    addStatus.className = 'add-status';

    if (charVal.length > 100) {
      addStatus.textContent = 'Введите слово или выражение длиной не более 100 символов.';
      addStatus.className = 'add-status error';
      return;
    }

    const controller = new AbortController();
    lookupController = controller;
    let timedOut = false;
    addLookupBtn.disabled = true;
    addLookupBtn.textContent = 'Определяю…';
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 20_000);

    try {
      const options = await fetchWordOptions(charVal, direction, controller.signal);
      if (controller.signal.aborted || addCharInput.value.trim() !== charVal) return;

      const saved = isChineseInput ? savedWordOptions(charVal) : [];
      const choices = uniqueDictionaryWords([...saved, ...options]).slice(0, 5);
      if (choices.length > 1) {
        showAddWordOptions(choices);
      } else if (choices.length === 1 || isChineseInput) {
        selectCharOption(choices[0] ?? { char: charVal, pinyin: '', translation: '' });
      } else {
        addStatus.textContent = 'Не удалось найти китайский перевод. Попробуйте другое слово.';
        addStatus.className = 'add-status error';
      }
    } catch (error) {
      if (controller.signal.aborted || addCharInput.value.trim() !== charVal) return;
      const saved = isChineseInput ? savedWordOptions(charVal).slice(0, 5) : [];
      if (saved.length > 1) {
        showAddWordOptions(saved);
      } else if (isChineseInput) {
        selectCharOption(saved[0] ?? { char: charVal, pinyin: '', translation: '' });
      }
      addStatus.textContent = error.message || 'Не удалось получить перевод. Попробуйте ещё раз.';
      addStatus.className = 'add-status error';
    } finally {
      clearTimeout(timeoutId);
      lookupController = null;
      addLookupBtn.disabled = false;
      addLookupBtn.textContent = 'Определить';

      if (timedOut && addCharInput.value.trim() === charVal) {
        addStatus.textContent = 'Пожалуйста, повторите попытку';
        addStatus.className = 'add-status error';
      }
    }
  }

  function savedWordOptions(char) {
    const key = normalizeWordField(char);
    return dictionary.filter(word => normalizeWordField(word.char) === key)
      .map(word => ({ char, pinyin: word.pinyin, translation: word.translation }));
  }


  function showAddWordOptions(options) {
    const header = makeElement('div', 'opt-header', 'Выберите нужный вариант:');
    addCharOptions.replaceChildren(header);

    for (const option of options) {
      const button = makeElement('button', 'add-char-option');
      button.type = 'button';
      button.append(
        makeElement('span', 'opt-char', option.char),
        makeElement('span', 'opt-pinyin', option.pinyin || '—'),
        makeElement('span', 'opt-translation', option.translation)
      );
      button.addEventListener('click', () => selectCharOption(option));
      addCharOptions.appendChild(button);
    }

    addCharOptions.style.display = 'flex';
  }

  function selectCharOption({ char, pinyin, translation }) {
    addCharInput.value = char;
    addPinyinInput.value = pinyin;
    addTranslationInput.value = translation;
    addCharOptions.style.display = 'none';
    setAddWordPreviewVisible(true);

    addStatus.className = 'add-status error';
    if (!pinyin && !translation) {
      addStatus.textContent = 'Не удалось определить автоматически — заполните поля вручную.';
    } else if (!pinyin) {
      addStatus.textContent = 'Пиньинь не определён — заполните вручную.';
    } else if (!translation) {
      addStatus.textContent = 'Перевод не получен — заполните вручную.';
    } else {
      addStatus.textContent = 'Проверьте и при необходимости отредактируйте поля.';
      addStatus.className = 'add-status loading';
    }
    addPinyinInput.focus();
  }

  async function confirmAddWord() {
    if (store.isAdding() || lookupController) return;
    if (store.isEditing()) {
      addStatus.textContent = 'Дождитесь завершения редактирования слова и повторите добавление.';
      addStatus.className = 'add-status error';
      return;
    }
    const candidateWord = {
      char: addCharInput.value.trim(),
      pinyin: addPinyinInput.value.trim(),
      translation: addTranslationInput.value.trim()
    };
    if (!candidateWord.char || !candidateWord.pinyin || !candidateWord.translation) {
      addStatus.textContent = 'Заполните иероглиф, пиньинь и перевод';
      addStatus.className = 'add-status error';
      return;
    }
    if (candidateWord.char.length > 100 || candidateWord.pinyin.length > 300 || candidateWord.translation.length > 2000) {
      addStatus.textContent = 'Слишком длинное поле: максимум 100 символов для слова, 300 для пиньиня и 2000 для перевода.';
      addStatus.className = 'add-status error';
      return;
    }

    store.beginMutation('add');
    const controls = [addConfirmBtn, addCancelBtn, addLookupBtn, addCharInput, addPinyinInput, addTranslationInput];
    const disabledBefore = controls.map(control => control.disabled);
    controls.forEach(control => { control.disabled = true; });
    addConfirmBtn.textContent = 'Проверяю и сохраняю…';
    addStatus.textContent = 'Проверяю наличие слова в Google Sheets…';
    addStatus.className = 'add-status loading';
    try {
      // Always check the live sheet, even if a matching local word already exists.
      const result = await sendWordToSheets(candidateWord);
      const localSaved = store.rememberConfirmedSharedWord(result.word);
      if (result.status === 'duplicate') {
        addStatus.textContent = 'Это слово уже есть в Google Sheets: ' + result.word.pinyin + ' — ' + result.word.translation;
        addStatus.className = 'add-status error';
        return;
      }
      addStatus.textContent = localSaved
        ? 'Слово сохранено в Google Sheets и локально'
        : 'Слово сохранено в Google Sheets. Локальную копию сохранить не удалось.';
      addStatus.className = 'add-status success';
      // Keep the confirmation visible. Do not erase a new entry with a delayed timer.
      setAddWordPreviewVisible(false);
      addCharOptions.style.display = 'none';
      addCharOptions.innerHTML = '';
      addCharInput.value = '';
      addPinyinInput.value = '';
      addTranslationInput.value = '';
    } catch (error) {
      addStatus.textContent = error.message || 'Не удалось подтвердить сохранение в Google Sheets.';
      addStatus.className = 'add-status error';
      // Preserve every field; neither a failed request nor an opaque response means success.
    } finally {
      controls.forEach((control, index) => { control.disabled = disabledBefore[index]; });
      addConfirmBtn.textContent = 'Добавить в Google Sheets';
      store.finishMutation();
    }
  }

  return {
    editWord(word) {
      document.querySelector('[data-tab="tab6"]').click();
      if (wordEditor) return;
      dictSearch.value = word.char;
      renderDictResults(searchDictionary(word.char), word, true);
    },
    refresh(focusWord) {
      updateAddWordMatches();
      renderDictResults(searchDictionary(dictSearch.value), focusWord);
    }
  };
}

export { initializeDictionaryUI };
