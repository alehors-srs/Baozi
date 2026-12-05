import { ANSWER_FEEDBACK_DELAY_MS, makeElement, shuffle } from './utils.js';
import { makeSpeakButton, speakChinese, speakChineseWithCallback, stopSpeech } from './speech.js';

function initializeQuiz(dictionary) {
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
      document.getElementById('test-count' + suffix).value = String(count);
      const poolSelect = document.getElementById('test-pool' + suffix);
      poolSelect.querySelector('option[value="25"]').disabled = count > 25;
      poolSelect.value = pool;
    }
    return { count, pool };
  }

  function startTest(settingsSuffix = '') {
    cancelTestPending();
    const settings = syncTestSettings(
      document.getElementById('test-count' + settingsSuffix).value,
      document.getElementById('test-pool' + settingsSuffix).value
    );
    testCount = settings.count;
    testPool = settings.pool;
    const pool = testPool === 'all' ? dictionary : dictionary.slice(-Number(testPool));
    if (pool.length === 0) {
      restartTest();
      document.getElementById('test-start-status').textContent = 'В словаре пока нет слов для теста.';
      return;
    }
    testQuestions = shuffle(pool).slice(0, Math.min(testCount, pool.length)).map(item => {
      const distractors = shuffle(dictionary.filter(d => d.translation !== item.translation)).slice(0, 3);
      const options = shuffle([item, ...distractors]).map(d => d.translation);
      return { char: item.char, pinyin: item.pinyin || '—', correct: item.translation, options: options, userAnswer: null, isCorrect: false };
    });
    testCurrentIdx = 0;
    testScore = 0;
    testMainQuestions = [];
    testIsReinforcement = false;
    document.getElementById('test-start-status').textContent = '';
    document.getElementById('test-results-list').innerHTML = '';
    document.getElementById('test-start').style.display = 'none';
    document.getElementById('test-result').style.display = 'none';
    document.getElementById('test-quiz').style.display = 'block';
    renderTestQuestion(false);
  }

  function restartTest() {
    cancelTestPending();
    testQuestions = [];
    testMainQuestions = [];
    testCurrentIdx = 0;
    testScore = 0;
    testIsReinforcement = false;
    document.getElementById('test-quiz').style.display = 'none';
    document.getElementById('test-result').style.display = 'none';
    document.getElementById('test-start').style.display = 'block';
    document.getElementById('test-start-status').textContent = '';
    document.getElementById('test-results-list').innerHTML = '';
  }

  function updateTestPrevButton() {
    const prevBtn = document.getElementById('test-prev-btn');
    if (prevBtn) {
      prevBtn.disabled = testCurrentIdx <= 0;
    }
  }

  function renderTestQuestion(isReview) {
    cancelTestPending();
    const q = testQuestions[testCurrentIdx];
    const container = document.getElementById('test-card-container');
    container.innerHTML = '';
    document.querySelector('#test-navigation .test-next-btn')?.remove();

    const fill = document.getElementById('test-progress-fill');
    const text = document.getElementById('test-progress-text');
    fill.style.width = ((testCurrentIdx) / testQuestions.length * 100) + '%';
    text.textContent = (testIsReinforcement ? 'Закрепление: вопрос ' : 'Вопрос ') +
      (testCurrentIdx + 1) + ' из ' + testQuestions.length;

    updateTestPrevButton();

    const card = document.createElement('div');
    card.className = 'test-card';

    const charDiv = document.createElement('div');
    charDiv.className = 'test-char';
    charDiv.textContent = q.char;

    // If reviewing or already answered, show pinyin and make char clickable
    if (isReview || q.userAnswer !== null) {
      charDiv.classList.add('test-char-clickable');
      charDiv.title = 'Нажмите, чтобы прослушать';
      charDiv.addEventListener('click', () => speakChinese(q.char));
    }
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
      document.getElementById('test-navigation').appendChild(nextBtn);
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
    const charDiv = card.querySelector('.test-char');
    const pinyinDiv = document.createElement('div');
    pinyinDiv.className = 'test-pinyin';
    pinyinDiv.textContent = q.pinyin;
    charDiv.parentElement.insertAdjacentElement('afterend', pinyinDiv);

    // Make character clickable for audio
    charDiv.classList.add('test-char-clickable');
    charDiv.title = 'Нажмите, чтобы прослушать';
    charDiv.addEventListener('click', () => speakChinese(q.char));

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
    document.getElementById('test-quiz').style.display = 'none';
    const resultDiv = document.getElementById('test-result');
    const scoreDiv = document.getElementById('test-score');
    const msgDiv = document.getElementById('test-msg');
    const listDiv = document.getElementById('test-results-list');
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
        makeElement('div', 'result-translation', q.correct)
      );
      listDiv.appendChild(row);
    });

    syncTestSettings(testCount, testPool);

    resultDiv.style.display = 'block';
  }

  for (const suffix of ['', '2']) {
    for (const field of ['test-count', 'test-pool']) {
      document.getElementById(field + suffix).addEventListener('change', () => {
        syncTestSettings(
          document.getElementById('test-count' + suffix).value,
          document.getElementById('test-pool' + suffix).value
        );
      });
    }
  }
  syncTestSettings(testCount, testPool);

  document.getElementById('test-start-btn').addEventListener('click', () => startTest());
  document.getElementById('test-restart-btn').addEventListener('click', () => startTest('2'));
  document.getElementById('test-restart-during-btn').addEventListener('click', restartTest);

  // Sound toggle button
  document.getElementById('test-sound-toggle').addEventListener('click', function() {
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
  document.getElementById('test-prev-btn').addEventListener('click', function() {
    if (testCurrentIdx > 0) {
      cancelTestPending();
      testCurrentIdx--;
      renderTestQuestion(testQuestions[testCurrentIdx].userAnswer !== null);
    }
  });
}

export { initializeQuiz };
