import { isExactWordMatch, validDictionaryWord } from './utils.js';

function createSheetsApi(config) {
  const GOOGLE_SHEETS_WEB_APP_URL = config.sheetsWebAppUrl;

  function sendWordToSheets(word) {
    return requestSheets('addWord', word);
  }

  function requestSheets(action, wordOrWords, originalWord) {
    const batch = action === 'addWords';
    const word = batch ? undefined : wordOrWords;
    return new Promise((resolve, reject) => {
      let endpoint;
      try { endpoint = new URL(GOOGLE_SHEETS_WEB_APP_URL); } catch (_) {
        reject(new Error('Подключение к Google Sheets ещё не настроено.'));
        return;
      }
      if (endpoint.protocol !== 'https:' || endpoint.hostname !== 'script.google.com' ||
          !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint.pathname) || endpoint.search || endpoint.hash) {
        reject(new Error('Нужен URL опубликованного Apps Script вида https://script.google.com/macros/s/…/exec.'));
        return;
      }
      if (navigator.onLine === false) {
        reject(new Error('Для работы с Google Sheets требуется интернет.'));
        return;
      }
      if (location.origin !== new URL(config.siteUrl).origin) {
        reject(new Error('Google Sheets доступен на опубликованном сайте ' + config.siteUrl));
        return;
      }

      const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)),
        byte => byte.toString(16).padStart(2, '0')).join('');
      const frame = document.createElement('iframe');
      frame.name = 'baozi_sheets_' + requestId;
      frame.hidden = true;
      frame.title = 'Подтверждение сохранения слова';
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = endpoint.href;
      form.target = frame.name;
      form.hidden = true;
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = 'payload';
      input.value = JSON.stringify(batch
        ? { action, requestId, words: wordOrWords }
        : { action, requestId, word, originalWord });
      form.appendChild(input);
      let timer;
      let finished = false;
      const cleanup = () => {
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        form.remove();
        frame.remove();
      };
      const fail = error => {
        if (finished) return;
        finished = true;
        cleanup();
        reject(error);
      };
      const onMessage = event => {
        // Apps Script renders its HTML response in a nested Google sandbox frame.
        // Match both its HTTPS origin and a fresh unpredictable request nonce.
        let origin;
        try { origin = new URL(event.origin); } catch (_) { return; }
        if (origin.protocol !== 'https:' ||
            !(origin.hostname === 'script.google.com' || origin.hostname === 'script.googleusercontent.com' ||
              origin.hostname.endsWith('-script.googleusercontent.com'))) return;
        const result = event.data;
        if (finished || !result || typeof result !== 'object' ||
            result.type !== 'baozi-sheets-result' || result.requestId !== requestId) return;
        if (result.status === 'error') {
          fail(new Error(typeof result.message === 'string' ? result.message : 'Ошибка сохранения в Google Sheets.'));
          return;
        }
        if (action === 'getDictionary') {
          if (result.status !== 'dictionary' || !/^[a-f0-9]{64}$/.test(result.version) ||
              !Array.isArray(result.words) || !result.words.every(validDictionaryWord)) {
            fail(new Error('Получен некорректный словарь. Сохранена предыдущая версия.'));
            return;
          }
          finished = true;
          cleanup();
          resolve(result);
          return;
        }
        if (batch) {
          if (result.status !== 'batch' || !Array.isArray(result.entries) ||
              result.entries.length !== wordOrWords.length ||
              !result.entries.every((entry, index) => entry &&
                ['added', 'duplicate'].includes(entry.status) && validDictionaryWord(entry.word) &&
                isExactWordMatch(entry.word, wordOrWords[index]))) {
            fail(new Error('Получен некорректный ответ сервера. Проверьте таблицу перед повторной отправкой.'));
            return;
          }
          finished = true;
          cleanup();
          resolve(result);
          return;
        }
        const updating = action === 'updateWord';
        const binding = action === 'setHskBinding';
        const validStatus = binding ? result.status === 'hskBindingUpdated'
          : updating ? result.status === 'updated' : ['added', 'duplicate'].includes(result.status);
        if (!validStatus || !validDictionaryWord(result.word) ||
            !(updating ? Object.keys(word).every(key => result.word[key] === word[key])
              : isExactWordMatch(result.word, word) && (!binding || result.word.hskEntryId === word.hskEntryId))) {
          fail(new Error('Получен некорректный ответ сервера. Проверьте таблицу перед повторной отправкой.'));
          return;
        }
        finished = true;
        cleanup();
        resolve(result);
      };
      window.addEventListener('message', onMessage);
      timer = setTimeout(() => fail(new Error(
        action === 'setHskBinding'
          ? 'Подтверждение привязки не получено. Повторите попытку.'
          : action === 'updateWord'
          ? 'Подтверждение не получено. Проверьте, сохранились ли изменения в таблице.'
          : 'Подтверждение не получено. Запись могла сохраниться — проверьте таблицу или повторите отправку: дубль будет проверен.'
      )), 45000);
      try {
        document.body.append(frame, form);
        form.submit();
      } catch (error) { fail(error); }
    });
  }

  return { requestSheets, sendWordToSheets };
}

export { createSheetsApi };
