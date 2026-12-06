import { isExactWordMatch, normalizeWordField, normalizeWordPinyin, uniqueDictionaryWords, validDictionaryWord } from './utils.js';

function createDictionaryStore({ config, dictionary, requestSheets, onChange }) {
  // Live shared dictionary; old custom entries stay separate from the shared snapshot.
  const SHARED_DICTIONARY_CACHE_KEY = config.sharedCacheKey;
  const CUSTOM_WORDS_KEY = config.customWordsKey;
  let sharedDictionaryWords = dictionary.map(word => ({ ...word }));
  let sharedDictionaryVersion = null;
  let dictionaryMutationEpoch = 0;
  let mutation = null;
  let dictionaryRefreshPromise = null;
  let dictionaryRefreshAgain = false;

  function readCustomDictionaryWords() {
    try {
      const stored = JSON.parse(localStorage.getItem(CUSTOM_WORDS_KEY) || '[]');
      if (!Array.isArray(stored)) return [];
      return uniqueDictionaryWords(stored.filter(validDictionaryWord));
    } catch (error) {
      console.warn('Не удалось прочитать локальные слова:', error);
      return [];
    }
  }

  function storeSharedDictionarySnapshot() {
    try {
      localStorage.setItem(SHARED_DICTIONARY_CACHE_KEY, JSON.stringify({
        words: sharedDictionaryWords, version: sharedDictionaryVersion, savedAt: Date.now()
      }));
      return true;
    } catch (error) {
      console.warn('Не удалось сохранить офлайн-копию общего словаря:', error);
      return false;
    }
  }

  function rebuildWorkingDictionary(focusWord) {
    const sharedKeys = new Set(sharedDictionaryWords.map(word => JSON.stringify([
      normalizeWordField(word.char), normalizeWordPinyin(word.pinyin), normalizeWordField(word.translation)
    ])));
    const local = readCustomDictionaryWords().filter(word => !sharedKeys.has(JSON.stringify([
      normalizeWordField(word.char), normalizeWordPinyin(word.pinyin), normalizeWordField(word.translation)
    ])));
    try { localStorage.setItem(CUSTOM_WORDS_KEY, JSON.stringify(local)); } catch (_) {}
    // Preserve the array reference and every active round; only the dictionary view is rendered.
    const merged = uniqueDictionaryWords([...sharedDictionaryWords, ...local]);
    dictionary.splice(0, dictionary.length, ...merged);
    onChange(focusWord);
  }

  function rememberConfirmedSharedWord(word) {
    return rememberConfirmedSharedWords([word]);
  }

  function rememberConfirmedSharedWords(words) {
    sharedDictionaryWords = uniqueDictionaryWords([...sharedDictionaryWords, ...words.map(word => ({ ...word }))]);
    const cached = storeConfirmedDictionary();
    rebuildWorkingDictionary();
    return cached;
  }

  function storeConfirmedDictionary() {
    sharedDictionaryVersion = null;
    return storeSharedDictionarySnapshot();
  }

  async function refreshDictionaryFromSheets(force = false) {
    if (document.hidden || navigator.onLine === false) return;
    if (mutation !== null || dictionaryRefreshPromise) {
      if (force) dictionaryRefreshAgain = true;
      return dictionaryRefreshPromise;
    }
    dictionaryRefreshAgain = false;
    const epoch = dictionaryMutationEpoch;
    dictionaryRefreshPromise = (async () => {
      try {
        const result = await requestSheets('getDictionary');
        // A read started before a write must never overwrite its confirmed word.
        if (epoch !== dictionaryMutationEpoch) {
          dictionaryRefreshAgain = true;
          return;
        }
        if (result.version === sharedDictionaryVersion) return;
        sharedDictionaryWords = uniqueDictionaryWords(result.words.map(word => ({ ...word })));
        sharedDictionaryVersion = result.version;
        storeSharedDictionarySnapshot();
        rebuildWorkingDictionary();
      } catch (error) {
        // Failed/invalid reads leave the last good dictionary and the form untouched.
        console.warn('Синхронизация словаря отложена:', error.message || error);
      }
    })();
    try { await dictionaryRefreshPromise; } finally {
      dictionaryRefreshPromise = null;
      if (dictionaryRefreshAgain && mutation === null) {
        dictionaryRefreshAgain = false;
        if (!document.hidden && navigator.onLine !== false) {
          setTimeout(() => { void refreshDictionaryFromSheets(); }, 0);
        }
      }
    }
  }

  // Read the saved snapshot before refreshing the shared dictionary.
  function initialize() {
    try {
      const raw = localStorage.getItem(SHARED_DICTIONARY_CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw);
        if (cached && Array.isArray(cached.words) && cached.words.every(validDictionaryWord) &&
            (cached.version === null || typeof cached.version === 'string')) {
          sharedDictionaryWords = uniqueDictionaryWords(cached.words);
          sharedDictionaryVersion = cached.version;
        }
      }
    } catch (error) { console.warn('Офлайн-копия словаря недоступна:', error); }
    rebuildWorkingDictionary();
    void refreshDictionaryFromSheets();
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void refreshDictionaryFromSheets(true);
    });
    window.addEventListener('online', () => { void refreshDictionaryFromSheets(true); });
  }

  function beginMutation(kind) {
    mutation = kind;
    dictionaryMutationEpoch++;
  }

  function finishMutation() {
    mutation = null;
    dictionaryMutationEpoch++;
    void refreshDictionaryFromSheets(true);
  }

  function replaceConfirmedSharedWord(originalWord, word) {
    const position = sharedDictionaryWords.findIndex(item => isExactWordMatch(item, originalWord));
    if (position === -1) sharedDictionaryWords.push(word);
    else sharedDictionaryWords[position] = word;
    return storeConfirmedDictionary();
  }

  async function saveHskBinding(originalWord, hskEntryId) {
    if (mutation !== null) throw new Error('Дождитесь завершения записи в словарь и повторите попытку.');
    beginMutation('edit');
    try {
      const { char, pinyin, translation } = originalWord;
      const result = await requestSheets('setHskBinding', { char, pinyin, translation, hskEntryId }, originalWord);
      replaceConfirmedSharedWord(originalWord, result.word);
      rebuildWorkingDictionary(result.word);
    } finally {
      finishMutation();
    }
  }

  return {
    words: dictionary,
    snapshot: () => dictionary.map(({ char, pinyin, translation }) => ({ char, pinyin, translation })),
    sharedEntries: () => new Set(sharedDictionaryWords),
    isSharedEntry: word => sharedDictionaryWords.includes(word),
    isAdding: () => mutation === 'add',
    isEditing: () => mutation === 'edit',
    beginMutation, finishMutation, initialize, rebuildWorkingDictionary, replaceConfirmedSharedWord,
    rememberConfirmedSharedWord, rememberConfirmedSharedWords, saveHskBinding
  };
}

export { createDictionaryStore };
