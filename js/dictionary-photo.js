import { cleanWordField, isExactWordMatch, makeElement, normalizeWordField, normalizeWordPinyin, validDictionaryWord } from './utils.js';

function initializeDictionaryPhoto({ store, requestSheets, requireConfiguration, fetchPhotoWords }) {
  const dictionary = store.words;

  const photoFile = document.getElementById('dictionary-photo-file');
  const photoRecognize = document.getElementById('dictionary-photo-recognize');
  const photoCancel = document.getElementById('dictionary-photo-cancel');
  const photoStatus = document.getElementById('dictionary-photo-status');
  const photoReview = document.getElementById('dictionary-photo-review');
  const photoPreview = document.getElementById('dictionary-photo-preview');
  const photoMore = document.getElementById('dictionary-photo-more');
  const photoRows = document.getElementById('dictionary-photo-rows');
  const photoSaveStatus = document.getElementById('dictionary-photo-save-status');
  const photoFields = [
    { name: 'char', label: 'Иероглифы', max: 100 },
    { name: 'pinyin', label: 'Пиньинь', max: 300 },
    { name: 'translation', label: 'Перевод', max: 2000 }
  ];

  function setPhotoStatus(element, message, state) {
    element.textContent = message;
    element.className = 'add-status ' + state;
  }

  function resetPhotoImport() {
    photoFile.value = '';
    photoPreview.removeAttribute('src');
    photoRows.replaceChildren();
    photoReview.hidden = true;
    photoMore.hidden = true;
    photoCancel.hidden = true;
    setPhotoStatus(photoStatus, '', '');
    setPhotoStatus(photoSaveStatus, '', '');
  }

  photoCancel.addEventListener('click', () => {
    resetPhotoImport();
    photoFile.focus();
  });

  photoFile.addEventListener('change', () => {
    photoCancel.hidden = photoFile.files.length === 0;
  });

  function readPhoto(file) {
    const extensionTypes = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
    const extension = file.name.split('.').pop().toLowerCase();
    const type = file.type || extensionTypes[extension];
    if (!Object.values(extensionTypes).includes(type)) {
      throw new Error('Выберите фото в формате JPEG, PNG или WebP.');
    }
    if (file.size === 0 || file.size > 5 * 1024 * 1024) {
      throw new Error('Выберите изображение размером до 5 МБ.');
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('Не удалось прочитать фотографию.'));
      reader.readAsDataURL(file.slice(0, file.size, type));
    });
  }

  function updatePhotoDuplicate(row) {
    const word = Object.fromEntries(photoFields.map(({ name }) =>
      [name, row.querySelector('[name="' + name + '"]').value]
    ));
    const exactMatch = validDictionaryWord(word) &&
      dictionary.some(savedWord => isExactWordMatch(savedWord, word));
    const label = row.querySelector('.dictionary-photo-duplicate');
    if (exactMatch) {
      label.textContent = ' — Уже есть в словаре';
      return;
    }

    const char = normalizeWordField(word.char);
    const pinyin = normalizeWordPinyin(word.pinyin).replace(/\s+/g, '');
    const spellingMatch = char && pinyin && dictionary.some(savedWord =>
      normalizeWordField(savedWord.char) === char &&
      normalizeWordPinyin(savedWord.pinyin).replace(/\s+/g, '') === pinyin
    );
    label.textContent = spellingMatch ? ' — Иероглифы и пиньинь уже есть в словаре' : '';
  }

  function makePhotoRow(word, index) {
    const row = makeElement('fieldset', 'dictionary-photo-row');
    const legend = makeElement('legend', '', 'Запись ' + (index + 1));
    legend.append(makeElement('span', 'dictionary-photo-duplicate'));
    row.append(legend);
    for (const { name, label, max } of photoFields) {
      const field = makeElement('div', 'add-word-field');
      const id = 'dictionary-photo-' + index + '-' + name;
      const caption = makeElement('label', '', label);
      caption.htmlFor = id;
      const input = makeElement('input');
      input.type = 'text';
      input.id = id;
      input.name = name;
      input.maxLength = max;
      input.required = true;
      input.value = word[name].replace(/\s+/g, ' ');
      if (name === 'char') input.lang = 'zh';
      field.append(caption, input);
      row.append(field);
    }
    const remove = makeElement('button', 'add-cancel-btn', 'Убрать');
    remove.type = 'button';
    remove.setAttribute('aria-label', 'Убрать запись ' + (index + 1));
    remove.addEventListener('click', () => {
      row.remove();
      if (!photoRows.childElementCount) {
        photoReview.hidden = true;
        photoPreview.removeAttribute('src');
        setPhotoStatus(photoStatus, 'Список пуст. Можно распознать другое фото.', '');
        photoRecognize.focus();
      }
    });
    row.append(remove);
    row.addEventListener('input', () => updatePhotoDuplicate(row));
    updatePhotoDuplicate(row);
    return row;
  }

  photoRecognize.addEventListener('click', async () => {
    const file = photoFile.files[0];
    if (!file) {
      setPhotoStatus(photoStatus, 'Сначала выберите фотографию.', 'error');
      return;
    }
    const controls = [photoFile, photoRecognize, photoCancel, ...photoReview.elements];
    controls.forEach(control => { control.disabled = true; });
    setPhotoStatus(photoStatus, 'Распознаю фото…', 'loading');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);
    try {
      requireConfiguration();
      const image = await readPhoto(file);
      const data = await fetchPhotoWords(image, controller.signal);
      if (!Array.isArray(data?.words) || data.words.length > 50 || typeof data.hasMore !== 'boolean' ||
          !data.words.every(word => word && photoFields.every(({ name, max }) =>
            typeof word[name] === 'string' && word[name].length <= max))) {
        throw new Error('Получен некорректный список слов. Попробуйте ещё раз.');
      }
      if (!data.words.length) throw new Error('Словарные записи не распознаны. Попробуйте более чёткий снимок.');
      photoPreview.src = image;
      photoRows.replaceChildren(...data.words.map(makePhotoRow));
      photoMore.hidden = !data.hasMore;
      photoReview.hidden = false;
      setPhotoStatus(photoSaveStatus, '', '');
      setPhotoStatus(photoStatus, 'Проверьте список и заполните пропущенные поля.', '');
    } catch (error) {
      let message = error.message;
      if (controller.signal.aborted) {
        message = 'Распознавание заняло слишком много времени. Пожалуйста, повторите попытку.';
      } else if (error instanceof TypeError) {
        message = 'Не удалось подключиться к сервису распознавания. Попробуйте ещё раз.';
      }
      setPhotoStatus(photoStatus, message, 'error');
    } finally {
      clearTimeout(timeout);
      controls.forEach(control => { control.disabled = false; });
    }
  });

  photoReview.addEventListener('submit', async event => {
    event.preventDefault();
    if (store.isAdding() || store.isEditing()) {
      setPhotoStatus(photoSaveStatus, 'Дождитесь завершения другой записи в словарь и повторите попытку.', 'error');
      return;
    }
    const words = [];
    for (const row of photoRows.children) {
      const word = {};
      for (const { name, label, max } of photoFields) {
        const input = row.querySelector('[name="' + name + '"]');
        word[name] = cleanWordField(input.value);
        if (!word[name] || word[name].length > max) {
          setPhotoStatus(photoSaveStatus, row.firstElementChild.textContent + ' — проверьте поле «' + label + '».', 'error');
          input.focus();
          return;
        }
      }
      words.push(word);
    }
    if (!words.length) return;

    store.beginMutation('add');
    const controls = [photoFile, photoRecognize, photoCancel, ...photoReview.elements];
    controls.forEach(control => { control.disabled = true; });
    setPhotoStatus(photoSaveStatus, 'Сохраняю список в Google Sheets…', 'loading');
    try {
      const { entries } = await requestSheets('addWords', words);
      const savedLocally = store.rememberConfirmedSharedWords(entries.map(entry => entry.word));
      const added = entries.filter(entry => entry.status === 'added').length;
      const duplicates = entries.length - added;
      const hasMore = !photoMore.hidden;
      resetPhotoImport();
      setPhotoStatus(photoSaveStatus, 'Добавлено: ' + added + '. Пропущено дублей: ' + duplicates + '.' +
        (hasMore ? ' Остальные записи можно загрузить отдельным снимком.' : '') +
        (savedLocally ? '' : ' Не удалось сохранить офлайн-копию.'), 'success');
    } catch (error) {
      setPhotoStatus(photoSaveStatus, error.message || 'Не удалось подтвердить сохранение в Google Sheets.', 'error');
    } finally {
      controls.forEach(control => { control.disabled = false; });
      store.finishMutation();
    }
  });

  return {
    updateDuplicates() {
      for (const row of photoRows.children) updatePhotoDuplicate(row);
    }
  };
}

export { initializeDictionaryPhoto };
