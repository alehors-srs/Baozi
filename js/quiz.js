import { ANSWER_FEEDBACK_DELAY_MS, makeElement, normalizeWordField, shuffle } from './utils.js';
import { makeSpeakButton, speakChineseWithCallback, stopSpeech } from './speech.js';
import { normalizeHskPinyin } from './hsk-stats.js';

function createPinyinQuestions(dictionary, pool, count) {
  const readings = new Map();
  const bySpelling = new Map();
  for (const { char, pinyin } of dictionary) {
    const key = normalizeHskPinyin(pinyin);
    if (!key) continue;
    const spelling = normalizeWordField(char);
    if (!bySpelling.has(spelling)) bySpelling.set(spelling, new Set());
    bySpelling.get(spelling).add(key);
    // Count vowel groups in joined pinyin, including unmarked neutral syllables.
    const vowels = key.normalize('NFD').replace(/\p{M}/gu, '').match(/[aeiou]+/g);
    readings.set(key, { pinyin, syllables: vowels?.length || 1 });
  }

  const questions = [];
  for (const item of shuffle(pool)) {
    const correct = item.pinyin;
    const reading = readings.get(normalizeHskPinyin(correct));
    if (!reading) continue;
    const excluded = bySpelling.get(normalizeWordField(item.char));
    if (readings.size - excluded.size < 3) continue;
    const same = [];
    const other = [];
    for (const [key, candidate] of readings) {
      if (excluded.has(key)) continue;
      const group = candidate.syllables === reading.syllables ? same : other;
      group.push(candidate.pinyin);
    }
    const distractors = shuffle(same).slice(0, 3);
    if (distractors.length < 3) distractors.push(...shuffle(other).slice(0, 3 - distractors.length));
    questions.push({
      char: item.char, pinyin: correct, translation: item.translation, correct,
      options: shuffle([correct, ...distractors]), userAnswer: null, isCorrect: false
    });
    if (questions.length === count) break;
  }
  return questions;
}

function initializeQuiz(dictionary) {
  const menu = document.getElementById('test-menu');
  const translation = document.getElementById('translation-test');
  const pinyin = translation.cloneNode(true);
  pinyin.id = 'pinyin-test';
  pinyin.querySelector('h2').textContent = 'Тест на пиньинь';
  pinyin.setAttribute('aria-labelledby', 'pinyin-test-title');
  for (const control of pinyin.querySelectorAll('[id]')) control.id = 'pinyin-' + control.id;
  for (const label of pinyin.querySelectorAll('label')) label.htmlFor = 'pinyin-' + label.htmlFor;
  translation.after(pinyin);

  for (const panel of [translation, pinyin]) {
    const round = initializeTestRound(dictionary, panel === pinyin);
    panel.addEventListener('pause', round.pause);
    menu.querySelector(`[aria-controls="${panel.id}"]`).addEventListener('click', () => {
      menu.hidden = true;
      panel.hidden = false;
      round.resume();
      panel.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }
}

function initializeTestRound(dictionary, isPinyin) {
  const element = id => document.getElementById(isPinyin ? 'pinyin-' + id : id);
  let testQuestions = [];
  let testCurrentIdx = 0;
  let testScore = 0;
  let testCount = 10;
  let testPool = 'all';
  let testMainQuestions = [];
  let testIsReinforcement = false;
  let testSoundEnabled = false;
  let testVersion = 0;
  const testTimers = new Set();

  function cancelTestPending() {
    testVersion++;
    for (const timer of testTimers) clearTimeout(timer);
    testTimers.clear();
    stopSpeech();
  }

  function setTestTimer(callback, delay, version) {
    const timer = setTimeout(() => {
      testTimers.delete(timer);
      if (version === testVersion) callback();
    }, delay);
    testTimers.add(timer);
    return timer;
  }

  // Keep both settings panels aligned; 25 recent words support tests of 10 or 25.
  function syncTestSettings(count, pool) {
    count = [10, 25, 50].includes(Number(count)) ? Number(count) : 10;
    pool = ['all', '25', '50', '100'].includes(pool) ? pool : 'all';
    if (count > 25 && pool === '25') pool = 'all';
    for (const suffix of ['', '2']) {
      element('test-count' + suffix).value = String(count);
      const poolSelect = element('test-pool' + suffix);
      poolSelect.querySelector('option[value="25"]').disabled = count > 25;
      poolSelect.value = pool;
    }
    return { count, pool };
  }

  function startTest(settingsSuffix = '') {
    cancelTestPending();
    const settings = syncTestSettings(
      element('test-count' + settingsSuffix).value,
      element('test-pool' + settingsSuffix).value
    );
    testCount = settings.count;
    testPool = settings.pool;
    const pool = testPool === 'all' ? dictionary : dictionary.slice(-Number(testPool));
    if (isPinyin) {
      testQuestions = createPinyinQuestions(dictionary, pool, testCount);
    } else {
      testQuestions = shuffle(pool).slice(0, Math.min(testCount, pool.length)).map(item => {
        const distractors = shuffle(dictionary.filter(d => d.translation !== item.translation)).slice(0, 3);
        const options = shuffle([item, ...distractors]).map(d => d.translation);
        return { char: item.char, pinyin: item.pinyin || '—', correct: item.translation, options: options, userAnswer: null, isCorrect: false };
      });
    }
    if (!testQuestions.length) {
      restartTest();
      element('test-start-status').textContent = pool.length
        ? 'Недостаточно разных чтений для четырёх вариантов. Выберите весь словарь или добавьте слова.'
        : 'В словаре пока нет слов для теста.';
      return;
    }
    testCurrentIdx = 0;
    testScore = 0;
    testMainQuestions = [];
    testIsReinforcement = false;
    element('test-start-status').textContent = '';
    element('test-results-list').innerHTML = '';
    element('test-start').style.display = 'none';
    element('test-result').style.display = 'none';
    element('test-quiz').style.display = 'block';
    renderTestQuestion(false);
  }

  function restartTest() {
    cancelTestPending();
    testQuestions = [];
    testMainQuestions = [];
    testCurrentIdx = 0;
    testScore = 0;
    testIsReinforcement = false;
    element('test-quiz').style.display = 'none';
    element('test-result').style.display = 'none';
    element('test-start').style.display = 'block';
    element('test-start-status').textContent = '';
    element('test-results-list').innerHTML = '';
  }

  function updateTestPrevButton() {
    const prevBtn = element('test-prev-btn');
    if (prevBtn) {
      prevBtn.disabled = testCurrentIdx <= 0;
    }
  }

  function renderTestQuestion(isReview) {
    cancelTestPending();
    const q = testQuestions[testCurrentIdx];
    const container = element('test-card-container');
    container.innerHTML = '';
    element('test-navigation').querySelector('.test-next-btn')?.remove();

    const fill = element('test-progress-fill');
    const text = element('test-progress-text');
    fill.style.width = ((testCurrentIdx) / testQuestions.length * 100) + '%';
    text.textContent = (testIsReinforcement ? 'Закрепление: вопрос ' : 'Вопрос ') +
      (testCurrentIdx + 1) + ' из ' + testQuestions.length;

    updateTestPrevButton();

    const card = document.createElement('div');
    card.className = 'test-card';

    const charDiv = document.createElement('div');
    charDiv.className = 'test-char';
    charDiv.textContent = q.char;

    const charRow = document.createElement('div');
    charRow.className = 'test-char-row';
    charRow.append(charDiv, makeSpeakButton(q.char, 'speak-btn-sm'));
    card.appendChild(charRow);

    if (isReview || q.userAnswer !== null) {
      const pinyinDiv = document.createElement('div');
      pinyinDiv.className = 'test-pinyin';
      pinyinDiv.textContent = q.pinyin;
      card.appendChild(pinyinDiv);
    }

    const optionsDiv = document.createElement('div');
    optionsDiv.className = 'test-options';

    q.options.forEach(opt => {
      const btn = document.createElement('div');
      btn.className = 'test-option';
      btn.textContent = opt;

      if (q.userAnswer !== null) {
        // Already answered — show result state
        btn.classList.add('disabled');
        if (opt === q.correct) {
          btn.classList.add('correct');
        } else if (opt === q.userAnswer) {
          btn.classList.add('wrong');
        }
      } else {
        btn.addEventListener('click', () => handleTestAnswer(btn, opt, q));
      }
      optionsDiv.appendChild(btn);
    });

    card.appendChild(optionsDiv);

    // If reviewing a previous card, add a "Next" button to go forward
    if (isReview || q.userAnswer !== null) {
      const nextBtn = document.createElement('button');
      nextBtn.className = 'test-prev-btn test-next-btn';
      nextBtn.textContent = 'Следующая →';
      nextBtn.addEventListener('click', () => {
        if (testQuestions[testCurrentIdx] !== q) return;
        cancelTestPending();
        testCurrentIdx++;
        if (testCurrentIdx < testQuestions.length) {
          renderTestQuestion(testQuestions[testCurrentIdx].userAnswer !== null);
        } else {
          showTestResult();
        }
      });
      element('test-navigation').appendChild(nextBtn);
    }

    container.appendChild(card);
  }

  function handleTestAnswer(btn, selected, q) {
    if (q.userAnswer !== null || testQuestions[testCurrentIdx] !== q) return;
    const version = testVersion;
    const allOptions = btn.parentElement.querySelectorAll('.test-option');
    allOptions.forEach(o => o.classList.add('disabled'));

    q.userAnswer = selected;
    if (selected === q.correct) {
      btn.classList.add('correct');
      q.isCorrect = true;
      if (!testIsReinforcement) testScore++;
    } else {
      btn.classList.add('wrong');
      q.isCorrect = false;
      allOptions.forEach(o => { if (o.textContent === q.correct) o.classList.add('correct'); });
    }

    // Show pinyin below the character
    const card = btn.closest('.test-card');
    const charRow = card.querySelector('.test-char-row');
    const pinyinDiv = document.createElement('div');
    pinyinDiv.className = 'test-pinyin';
    pinyinDiv.textContent = q.pinyin;
    charRow.insertAdjacentElement('afterend', pinyinDiv);

    function advance() {
      if (version !== testVersion || testQuestions[testCurrentIdx] !== q) return;
      testCurrentIdx++;
      if (testCurrentIdx < testQuestions.length) {
        renderTestQuestion(testQuestions[testCurrentIdx].userAnswer !== null);
      } else {
        showTestResult();
      }
    }

    if (testSoundEnabled) {
      let advanced = false;
      let fallbackTimer = null;
      function doAdvance() {
        if (advanced || version !== testVersion) return;
        advanced = true;
        clearTimeout(fallbackTimer);
        testTimers.delete(fallbackTimer);
        setTestTimer(advance, 500, version);
      }
      fallbackTimer = setTestTimer(doAdvance, 8000, version);
      speakChineseWithCallback(q.char, doAdvance);
    } else {
      setTestTimer(advance, ANSWER_FEEDBACK_DELAY_MS, version);
    }
  }

  function showTestResult() {
    cancelTestPending();
    // Keep the first attempt intact, even across several reinforcement rounds.
    if (!testIsReinforcement) testMainQuestions = testQuestions.slice();
    const mistakes = testQuestions.filter(q => !q.isCorrect);
    if (mistakes.length > 0) {
      testQuestions = shuffle(mistakes).map(q => ({
        ...q,
        options: shuffle(q.options),
        userAnswer: null,
        isCorrect: false
      }));
      testCurrentIdx = 0;
      testIsReinforcement = true;
      renderTestQuestion(false);
      return;
    }
    element('test-quiz').style.display = 'none';
    const resultDiv = element('test-result');
    const scoreDiv = element('test-score');
    const msgDiv = element('test-msg');
    const listDiv = element('test-results-list');
    const total = testMainQuestions.length;

    scoreDiv.textContent = 'Основной тест: ' + testScore + ' / ' + total;
    if (testScore === total) { scoreDiv.className = 'test-result-score score-green'; msgDiv.textContent = 'Идеально! 🎉'; }
    else if (testScore >= Math.ceil(total * 0.7)) { scoreDiv.className = 'test-result-score score-orange'; msgDiv.textContent = 'Хороший результат!'; }
    else { scoreDiv.className = 'test-result-score score-red'; msgDiv.textContent = 'Нужно больше практики'; }

    if (testIsReinforcement) msgDiv.textContent += ' Закрепление завершено ✓';

    listDiv.innerHTML = '';
    testMainQuestions.forEach(q => {
      const row = document.createElement('div');
      row.className = 'result-row ' + (q.isCorrect ? 'ok' : 'err');
      const charPinyin = makeElement('div', 'result-char-pinyin');
      charPinyin.append(
        makeElement('div', 'result-char', q.char),
        makeElement('div', 'result-pinyin', q.pinyin)
      );
      row.append(
        makeElement('div', 'result-mark', q.isCorrect ? '✓' : '✗'),
        charPinyin,
        makeElement('div', 'result-translation', q.translation ?? q.correct)
      );
      listDiv.appendChild(row);
    });

    syncTestSettings(testCount, testPool);

    resultDiv.style.display = 'block';
  }

  for (const suffix of ['', '2']) {
    for (const field of ['test-count', 'test-pool']) {
      element(field + suffix).addEventListener('change', () => {
        syncTestSettings(
          element('test-count' + suffix).value,
          element('test-pool' + suffix).value
        );
      });
    }
  }
  syncTestSettings(testCount, testPool);

  element('test-start-btn').addEventListener('click', () => startTest());
  element('test-restart-btn').addEventListener('click', () => startTest('2'));
  element('test-restart-during-btn').addEventListener('click', restartTest);

  // Sound toggle button
  element('test-sound-toggle').addEventListener('click', function() {
    testSoundEnabled = !testSoundEnabled;
    this.textContent = testSoundEnabled ? '🔊' : '🔇';
    this.setAttribute('aria-pressed', String(testSoundEnabled));
    const label = testSoundEnabled ? 'Отключить озвучку' : 'Включить озвучку';
    this.setAttribute('aria-label', label);
    this.title = label;
    if (!testSoundEnabled) {
      this.classList.add('muted');
    } else {
      this.classList.remove('muted');
    }
  });

  // Previous card button
  element('test-prev-btn').addEventListener('click', function() {
    if (testCurrentIdx > 0) {
      cancelTestPending();
      testCurrentIdx--;
      renderTestQuestion(testQuestions[testCurrentIdx].userAnswer !== null);
    }
  });

  return {
    pause: cancelTestPending,
    resume() {
      // A paused feedback timer must leave a way to advance.
      if (element('test-quiz').style.display === 'block') renderTestQuestion(false);
    }
  };
}

export { createPinyinQuestions, initializeQuiz };
