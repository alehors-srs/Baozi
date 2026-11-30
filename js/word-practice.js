import { checkAnswer, checkPinyin, makeElement, shuffle } from './utils.js';
import { makeSpeakButton } from './speech.js';

function initializeWordPractice(dictionary) {
  // Сохраняем фокус в поле при нажатии подсказки или озвучки.
  document.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0) return;
    if (!(event.target instanceof Element)) return;

    const control = event.target.closest('.hint-link, .speak-btn');
    if (!control) return;

    const card = control.closest('#quiz .card, #quiz2 .card');
    if (!card) return;

    const input = card.querySelector('input');
    if (!input || document.activeElement !== input) return;

    // Не переключаем фокус; действие выполняет существующий обработчик click.
    event.preventDefault();
  }, { passive: false });

  function resetQuizTransition(state, buttonId) {
    clearTimeout(state.timer);
    state.timer = null;
    state.transitioning = false;
    state.round = (state.round || 0) + 1;
    document.getElementById(buttonId).disabled = false;
  }

  // Обновляем существующую карточку, не удаляя поле ввода из документа.
  function updateQuizCardInPlace(quiz, state, focusInput, reverse = false) {
    const card = quiz.querySelector('.card');
    if (!card || state.idx >= state.items.length) return false;
    const item = state.items[state.idx];
    quiz.querySelector('.quiz-progress-text').textContent =
      'Слово ' + (state.idx + 1) + ' из ' + state.items.length;
    card.classList.remove('correct', 'wrong');
    card.querySelector('.char').textContent = reverse ? item.translation : item.char;
    const speaker = card.querySelector('.speak-btn');
    speaker.replaceWith(makeSpeakButton(item.char, 'speak-btn'));
    const input = card.querySelector('input');
    input.value = '';
    if (reverse) {
      input.dataset.pinyin = item.pinyin;
      input.dataset.char = item.char;
    } else {
      input.dataset.correct = item.translation;
      input.dataset.pinyin = item.pinyin || '';
    }
    const hint = card.querySelector('.hint');
    hint.classList.remove('show');
    hint.textContent = reverse
      ? 'Пиньинь: ' + item.pinyin + ' | Иероглиф: ' + item.char
      : 'Пиньинь: ' + (item.pinyin || '—') + ' | Перевод: ' + item.translation;
    card.querySelector('.hint-link').textContent = 'показать ответ';
    state.answered = false;
    if (focusInput && quiz.getClientRects().length > 0) {
      input.focus({ preventScroll: true });
    }
    return true;
  }

  function moveQuizNext(state, render, buttonId, delay = 0) {
    if (state.transitioning || state.idx >= state.items.length) return;
    const section = document.getElementById(buttonId).closest('.tab-content');
    if (section.getClientRects().length > 0) {
      const input = section.querySelector('.card input');
      if (input) input.focus({ preventScroll: true });
    }
    const round = state.round;
    state.transitioning = true;
    document.getElementById(buttonId).disabled = true;
    state.timer = setTimeout(() => {
      if (round !== state.round) return;
      state.timer = null;
      state.idx++;
      state.transitioning = false;
      document.getElementById(buttonId).disabled = state.idx >= state.items.length;
      render(true);
    }, delay);
  }

  // Настройки показываем до запуска раунда; отменяем отложенный переход карточки.
  function showQuizStart(suffix = '') {
    resetQuizTransition(suffix === '2' ? quiz2State : quiz1State, 'next-btn' + suffix);
    document.getElementById('quiz-start' + suffix).hidden = false;
    document.getElementById('quiz-round' + suffix).hidden = true;
  }

  function startQuizRound(suffix = '') {
    document.getElementById('quiz-start' + suffix).hidden = true;
    document.getElementById('quiz-round' + suffix).hidden = false;
    if (suffix === '2') renderQuiz2();
    else renderQuiz();
  }

  document.getElementById('quiz-start-btn')
    .addEventListener('click', () => startQuizRound());
  document.getElementById('quiz-start-btn2')
    .addEventListener('click', () => startQuizRound('2'));

  // === TAB 1: 字 - АБВ ===

  let quiz1State = { items: [], idx: 0, results: [], answered: false, transitioning: false, timer: null, round: 0 };

  function renderQuiz(focusInput = false) {
    resetQuizTransition(quiz1State, 'next-btn');
    document.getElementById('next-btn').style.display = '';
    const selectedPool = document.getElementById('quiz-pool').value;
    const pool = selectedPool === 'all'
      ? dictionary
      : dictionary.slice(-Number(selectedPool));
    quiz1State.items = shuffle(pool).slice(0, Math.min(10, pool.length));
    quiz1State.idx = 0;
    quiz1State.results = [];
    quiz1State.answered = false;
    document.getElementById('result-banner').textContent = '';
    document.getElementById('result-banner').className = '';
    const tab1 = document.getElementById('tab1');
    const rl1 = tab1.querySelector('.results-list');
    if (rl1) rl1.remove();
    renderQuizCard(focusInput === true);
  }

  function renderQuizCard(focusInput = false) {
    const quiz = document.getElementById('quiz');
    if (updateQuizCardInPlace(quiz, quiz1State, focusInput, false)) return;
    quiz.innerHTML = '';
    if (quiz1State.idx >= quiz1State.items.length) {
      document.getElementById('next-btn').disabled = true;
      document.getElementById('next-btn').style.display = 'none';
      showQuizResults(quiz1State.results, document.getElementById('result-banner'));
      return;
    }
    const item = quiz1State.items[quiz1State.idx];
    const progress = document.createElement('div');
    progress.className = 'quiz-progress-text';
    progress.textContent = 'Слово ' + (quiz1State.idx + 1) + ' из ' + quiz1State.items.length;
    quiz.appendChild(progress);

    const card = document.createElement('div');
    card.className = 'card';
    card.id = 'quiz-card-current';
    const top = makeElement('div', 'card-top');
    const char = makeElement('div', 'char', item.char);
    top.append(char, makeSpeakButton(item.char, 'speak-btn'));

    const body = makeElement('div', 'card-body');
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Перевод на русский…';
    input.id = 'quiz-input';
    input.dataset.correct = item.translation;
    input.dataset.pinyin = item.pinyin || '';
    const hintLink = makeElement('span', 'hint-link', 'показать ответ');
    hintLink.addEventListener('click', () => toggleHint(hintLink));
    const hint = makeElement('div', 'hint', 'Пиньинь: ' + (item.pinyin || '—') + ' | Перевод: ' + item.translation);
    body.append(input, hintLink, hint);
    card.append(top, body);
    quiz.appendChild(card);
    quiz1State.answered = false;
    const inp = card.querySelector('input');
    // Вход в раздел — без курсора; следующая видимая карточка — с курсором.
    if (focusInput && inp.getClientRects().length > 0) {
      inp.focus({ preventScroll: true });
    }
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleQuiz1Next();
      }
    });
  }

  function handleQuiz1Next() {
    if (quiz1State.transitioning || quiz1State.idx >= quiz1State.items.length) return;
    const card = document.getElementById('quiz-card-current');
    if (!card) return;

    if (quiz1State.answered) {
      moveQuizNext(quiz1State, renderQuizCard, 'next-btn');
      return;
    }

    const inp = card.querySelector('input');
    const item = quiz1State.items[quiz1State.idx];
    const empty = !inp.value.trim();
    const ok = !empty && (checkAnswer(inp.value, inp.dataset.correct));
    quiz1State.results.push({
      char: item.char,
      pinyin: item.pinyin || '—',
      translation: item.translation,
      userAnswer: empty ? '(пусто)' : inp.value,
      correct: ok
    });
    card.classList.remove('correct', 'wrong');
    card.classList.add(ok ? 'correct' : 'wrong');
    quiz1State.answered = true;
    if (ok || empty) {
      moveQuizNext(quiz1State, renderQuizCard, 'next-btn', 500);
    }
  }

  function toggleHint(link) {
    const hint = link.nextElementSibling;
    hint.classList.toggle('show');
    link.textContent = hint.classList.contains('show') ? 'скрыть ответ' : 'показать ответ';
  }

  document.getElementById('next-btn').addEventListener('click', handleQuiz1Next);
  document.getElementById('new-btn').addEventListener('click', () => showQuizStart());


  // === TAB 2: АБВ - 字 ===

  let quiz2State = { items: [], idx: 0, results: [], answered: false, transitioning: false, timer: null, round: 0 };

  function renderQuiz2(focusInput = false) {
    resetQuizTransition(quiz2State, 'next-btn2');
    document.getElementById('next-btn2').style.display = '';
    const selectedPool = document.getElementById('quiz-pool2').value;
    const pool = selectedPool === 'all'
      ? dictionary
      : dictionary.slice(-Number(selectedPool));
    quiz2State.items = shuffle(pool).slice(0, Math.min(10, pool.length));
    quiz2State.idx = 0;
    quiz2State.results = [];
    quiz2State.answered = false;
    document.getElementById('result-banner2').textContent = '';
    document.getElementById('result-banner2').className = '';
    const tab2 = document.getElementById('tab2');
    const rl2 = tab2.querySelector('.results-list');
    if (rl2) rl2.remove();
    renderQuiz2Card(focusInput === true);
  }

  function renderQuiz2Card(focusInput = false) {
    const quiz = document.getElementById('quiz2');
    if (updateQuizCardInPlace(quiz, quiz2State, focusInput, true)) return;
    quiz.innerHTML = '';
    if (quiz2State.idx >= quiz2State.items.length) {
      document.getElementById('next-btn2').disabled = true;
      document.getElementById('next-btn2').style.display = 'none';
      showQuizResults(quiz2State.results, document.getElementById('result-banner2'));
      return;
    }
    const item = quiz2State.items[quiz2State.idx];
    const progress = document.createElement('div');
    progress.className = 'quiz-progress-text';
    progress.textContent = 'Слово ' + (quiz2State.idx + 1) + ' из ' + quiz2State.items.length;
    quiz.appendChild(progress);

    const card = document.createElement('div');
    card.className = 'card';
    card.id = 'quiz2-card-current';
    const top = makeElement('div', 'card-top');
    const char = makeElement('div', 'char', item.translation);
    char.style.fontSize = '16px';
    top.append(char, makeSpeakButton(item.char, 'speak-btn'));

    const body = makeElement('div', 'card-body');
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Введите пиньинь или иероглиф…';
    input.id = 'quiz2-input';
    input.dataset.pinyin = item.pinyin;
    input.dataset.char = item.char;
    const hintLink = makeElement('span', 'hint-link', 'показать ответ');
    hintLink.addEventListener('click', () => toggleHint2(hintLink));
    const hint = makeElement('div', 'hint', 'Пиньинь: ' + item.pinyin + ' | Иероглиф: ' + item.char);
    body.append(input, hintLink, hint);
    card.append(top, body);
    quiz.appendChild(card);
    quiz2State.answered = false;
    const inp = card.querySelector('input');
    // Вход в раздел — без курсора; следующая видимая карточка — с курсором.
    if (focusInput && inp.getClientRects().length > 0) {
      inp.focus({ preventScroll: true });
    }
    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleQuiz2Next();
      }
    });
  }

  function handleQuiz2Next() {
    if (quiz2State.transitioning || quiz2State.idx >= quiz2State.items.length) return;
    const card = document.getElementById('quiz2-card-current');
    if (!card) return;

    if (quiz2State.answered) {
      moveQuizNext(quiz2State, renderQuiz2Card, 'next-btn2');
      return;
    }

    const inp = card.querySelector('input');
    const item = quiz2State.items[quiz2State.idx];
    const empty = !inp.value.trim();
    const ok = !empty && (checkPinyin(inp.value, inp.dataset.pinyin) || inp.value.trim() === item.char);
    quiz2State.results.push({
      char: item.char,
      pinyin: item.pinyin,
      translation: item.translation,
      userAnswer: empty ? '(пусто)' : inp.value,
      correct: ok
    });
    card.classList.remove('correct', 'wrong');
    card.classList.add(ok ? 'correct' : 'wrong');
    quiz2State.answered = true;
    if (ok || empty) {
      moveQuizNext(quiz2State, renderQuiz2Card, 'next-btn2', 500);
    }
  }

  function toggleHint2(link) {
    const hint = link.nextElementSibling;
    hint.classList.toggle('show');
    link.textContent = hint.classList.contains('show') ? 'скрыть ответ' : 'показать ответ';
  }

  document.getElementById('next-btn2').addEventListener('click', handleQuiz2Next);
  document.getElementById('new-btn2').addEventListener('click', () => showQuizStart('2'));


  // === SHARED: Results list ===

  function showQuizResults(results, banner) {
    const container = banner.parentElement;
    let existing = container.querySelector('.results-list');
    if (existing) existing.remove();

    const correctCount = results.filter(r => r.correct).length;
    const total = results.length;
    if (correctCount === total) { banner.textContent = 'Идеально! ' + correctCount + ' из ' + total + '! 🎉'; banner.className = 'score-green'; }
    else if (correctCount >= Math.ceil(total * 0.7)) { banner.textContent = 'Хорошо! ' + correctCount + ' из ' + total; banner.className = 'score-orange'; }
    else { banner.textContent = 'Нужно больше практики — ' + correctCount + ' из ' + total; banner.className = 'score-red'; }

    const list = document.createElement('div');
    list.className = 'results-list';
    results.forEach(r => {
      const row = document.createElement('div');
      row.className = 'result-row ' + (r.correct ? 'ok' : 'err');
      const charPinyin = makeElement('div', 'result-char-pinyin');
      charPinyin.append(
        makeElement('div', 'result-char', r.char),
        makeElement('div', 'result-pinyin', r.pinyin)
      );
      row.append(
        makeElement('div', 'result-mark', r.correct ? '✓' : '✗'),
        charPinyin,
        makeElement('div', 'result-translation', r.translation)
      );
      list.appendChild(row);
    });
    container.appendChild(list);
  }

  return { showStart: showQuizStart };
}

export { initializeWordPractice };
