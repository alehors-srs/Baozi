import { makeElement, normalize, normalizePinyin } from './utils.js';
import { makeSpeakButton, stopSpeech } from './speech.js';

function initializeNames(namesData) {
  function searchNames(query) {
    const q = query.trim().toLowerCase();
    if (!q) return namesData;

    const results = [];
    const seen = new Set();

    namesData.forEach(item => {
      let match = false;

      // Search by Chinese character
      if (item.char && item.char.includes(query.trim())) {
        match = true;
      }

      // Search by pinyin (with and without tones)
      if (item.pinyin) {
        const pinyinNorm = normalizePinyin(item.pinyin);
        const qNorm = normalizePinyin(q);
        if (pinyinNorm.includes(qNorm) || item.pinyin.toLowerCase().includes(q)) {
          match = true;
        }
      }

      // Search by Russian translation
      if (item.translation) {
        const transNorm = normalize(item.translation);
        const qTransNorm = normalize(q);
        if (transNorm.includes(qTransNorm)) {
          match = true;
        }
      }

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

  function renderNamesResults(results) {
    const container = document.getElementById('names-results');
    if (!container) return;
    stopSpeech(container);
    if (results.length === 0) {
      container.innerHTML = '<div class="dict-empty">Ничего не найдено. Попробуйте другой запрос.</div>';
      return;
    }
    container.innerHTML = '';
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
      container.appendChild(div);
    });
  }

  const namesSearchInput = document.getElementById('names-search');
  if (namesSearchInput) {
    namesSearchInput.addEventListener('input', (e) => {
      const results = searchNames(e.target.value);
      renderNamesResults(results);
    });
    // Show all names initially
    renderNamesResults(namesData);
  }
}

export { initializeNames };
