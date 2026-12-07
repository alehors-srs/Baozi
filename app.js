import { readConfig } from './js/config.js';
import { initializeNavigation } from './js/navigation.js';
import { speakChinese } from './js/speech.js';
import { initializeWordPractice } from './js/word-practice.js';
import { initializeQuiz } from './js/quiz.js';
import { initializeHanziPractice } from './js/hanzi.js';
import { initializeNames } from './js/names.js';
import { createDictionaryStore } from './js/dictionary-store.js';
import { createSheetsApi } from './js/sheets-api.js';
import { initializeDictionaryUI } from './js/dictionary-ui.js';
import { initializeDictionaryPhoto } from './js/dictionary-photo.js';
import { createAiApi } from './js/ai-api.js';
import { initializeHskStats } from './js/hsk-stats.js';
import { initializeSentences } from './sentences.js';

function initializeApp(embeddedHskReference) {
  const config = readConfig();
  const dictionary = window.dictionary;
  if (!dictionary) {
    document.body.innerHTML = '<div class="loading">Ошибка: файл words.js не найден. Убедитесь, что words.js лежит рядом с index.html.</div>';
    return;
  }
  const names = window.names || [];
  const { requestSheets, sendWordToSheets } = createSheetsApi(config);
  const { requireConfiguration, fetchWordOptions, fetchPhotoWords } = createAiApi(config);
  const store = createDictionaryStore({ config, dictionary, requestSheets, onChange: refreshDictionaryViews });
  window.TrainerDictionary = Object.freeze({ snapshot: store.snapshot });

  initializeNavigation(initializeWordPractice(store.words));
  const dictionaryUI = initializeDictionaryUI({
    store, requestSheets, sendWordToSheets, fetchWordOptions,
    openHskBinding: word => refreshHskStats.openBinding(word)
  });
  const dictionaryPhoto = initializeDictionaryPhoto({ store, requestSheets, requireConfiguration, fetchPhotoWords });
  const dictionaryCounts = document.querySelectorAll('[data-dictionary-record-count]');
  const refreshHskStats = initializeHskStats(store.words, embeddedHskReference, {
    canEdit: store.isSharedEntry,
    editWord: dictionaryUI.editWord,
    saveBinding: store.saveHskBinding
  });

  function refreshDictionaryViews(focusWord) {
    const countText = 'Записей в словаре — ' + store.words.length;
    for (const element of dictionaryCounts) {
      if (element.textContent !== countText) element.textContent = countText;
    }
    dictionaryPhoto.updateDuplicates();
    dictionaryUI.refresh(focusWord);
    refreshHskStats();
  }

  store.initialize();
  dictionaryUI.renderInitial();
  initializeNames(names);
  initializeQuiz(store.words);
  // После установки новой версии SW один раз загружаем актуальный комплект файлов.
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !reloading) {
        reloading = true;
        location.reload();
      }
    });
    const register = () => {
      navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' })
        .catch(error => console.warn('Не удалось включить офлайн-режим:', error));
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }
  initializeHanziPractice(store.words, names);
  initializeSentences({ config, snapshot: window.TrainerDictionary.snapshot, speakChinese });
}

initializeApp(/* __EMBEDDED_HSK_VOCAB__ */);
