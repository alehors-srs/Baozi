import { checkAnswer, checkPinyin, makeElement, shuffle } from './utils.js';
import { createPlayback, speakChinese, speakChineseWithCallback, stopSpeech } from './speech.js';

function initializeWordPractice(dictionary) {
  function initializeMode(reverse = false) {
    const suffix = reverse ? '2' : '';
    const element = id => document.getElementById(id + suffix);
    const quiz = element('quiz');
    const banner = element('result-banner');
    const restart = element('new-btn');
    const startStatus = element('quiz-start-status');

    // Поле ввода остаётся в DOM при переходах, чтобы сохранить фокус и экранную клавиатуру.
    const progress = makeElement('div', 'quiz-progress-text');
    const navigation = makeElement('div', 'test-navigation');
    navigation.setAttribute('role', 'group');
    navigation.setAttribute('aria-label', 'Озвучка и просмотр карточек');
    const soundToggle = makeElement('button', 'test-sound-toggle');
    soundToggle.type = 'button';
    const speaker = makeElement('button', 'speak-btn', '🔊');
    speaker.type = 'button';
    speaker.setAttribute('aria-label', 'Прослушать слово');
    const previous = makeElement('button', 'test-prev-btn', '← Предыдущая');
    previous.type = 'button';
    const next = makeElement('button', 'test-prev-btn', 'Следующая →');
    next.type = 'button';
    navigation.append(soundToggle, previous, next);

    const card = makeElement('div', 'card');
    card.id = quiz.id + '-card-current';
    const top = makeElement('div', 'card-top');
    const prompt = makeElement('div', 'char');
    if (reverse) prompt.style.fontSize = '16px';
    top.append(prompt, speaker);

    const body = makeElement('div', 'card-body');
    const input = document.createElement('input');
    input.type = 'text';
    input.id = quiz.id + '-input';
    input.placeholder = reverse ? 'Введите пиньинь или иероглиф…' : 'Перевод на русский…';
    const actions = makeElement('div', 'hanzi-actions');
    const check = makeElement('button', 'test-btn', 'Проверить');
    check.type = 'button';
    actions.appendChild(check);
    const hintLink = makeElement('span', 'hint-link', 'показать ответ');
    const hint = makeElement('div', 'hint');
    const feedback = makeElement('div', 'word-answer');
    feedback.setAttribute('aria-live', 'polite');
    body.append(input, actions, hintLink, hint, feedback);
    card.append(top, body);
    quiz.append(progress, navigation, card);

    let cards = [];
    let index = 0;
    let firstPassResults = [];
    let reinforcing = false;
    let soundEnabled = false;
    let pending = false;
    let composing = false;
    let lastCompositionEnd = -Infinity;

    const playback = createPlayback({
      speak: speakChineseWithCallback,
      stop: stopSpeech,
      setTimer: setTimeout,
      clearTimer: clearTimeout,
      onAdvance: advance,
      isActive: () => !document.hidden && quiz.getClientRects().length > 0
    });

    function updateSoundButton() {
      soundToggle.textContent = soundEnabled ? '🔊' : '🔇';
      soundToggle.classList.toggle('muted', !soundEnabled);
      soundToggle.setAttribute('aria-pressed', String(soundEnabled));
      const label = soundEnabled ? 'Отключить озвучку ответов' : 'Включить озвучку ответов';
      soundToggle.setAttribute('aria-label', label);
      soundToggle.title = label;
    }

    function pause() {
      playback.cancel();
    }

    function resume() {
      if (!pending || playback.isPending() || document.hidden || !quiz.getClientRects().length) return;
      playback.schedule(false, cards[index].item.char);
    }

    function renderHint() {
      const open = cards[index].hintOpen;
      hint.classList.toggle('show', open);
      hintLink.textContent = open ? 'скрыть ответ' : 'показать ответ';
    }

    function renderAnswer() {
      const { item, attempt, draft } = cards[index];
      const feedbackClass = attempt && (attempt.correct ? 'correct' : 'wrong');
      card.classList.toggle('correct', feedbackClass === 'correct');
      card.classList.toggle('wrong', feedbackClass === 'wrong');
      input.value = attempt ? attempt.userAnswer : draft;
      input.readOnly = !!attempt;
      if (attempt) input.setAttribute('aria-invalid', String(!attempt.correct));
      else input.removeAttribute('aria-invalid');
      feedback.replaceChildren();
      if (attempt) {
        feedback.append(
          makeElement('div', 'test-pinyin', item.pinyin || '—'),
          makeElement('div', 'test-option ' + feedbackClass, reverse ? item.char : item.translation)
        );
      }
      previous.disabled = index === 0;
      next.disabled = !attempt;
      check.disabled = !!attempt;
    }

    function renderCard(focusInput) {
      const { item } = cards[index];
      progress.textContent = (reinforcing ? 'Закрепление ошибок · ' : '') +
        'Слово ' + (index + 1) + ' из ' + cards.length;
      prompt.textContent = reverse ? item.translation : item.char;
      hint.textContent = reverse
        ? 'Пиньинь: ' + item.pinyin + ' | Иероглиф: ' + item.char
        : 'Пиньинь: ' + (item.pinyin || '—') + ' | Перевод: ' + item.translation;
      renderHint();
      renderAnswer();
      if (focusInput && quiz.getClientRects().length) input.focus({ preventScroll: true });
    }

    function submit() {
      const current = cards[index];
      if (!current || current.attempt || composing || !quiz.getClientRects().length) return;
      const { item } = current;
      const userAnswer = input.value;
      const correct = !!userAnswer.trim() && (reverse
        ? checkPinyin(userAnswer, String(item.pinyin)) || userAnswer.trim() === item.char
        : checkAnswer(userAnswer, item.translation));
      current.attempt = { ...item, pinyin: reverse ? item.pinyin : item.pinyin || '—', userAnswer, correct };
      const checkWasFocused = document.activeElement === check;
      renderAnswer();
      if (checkWasFocused) next.focus({ preventScroll: true });
      pending = true;
      playback.schedule(soundEnabled, item.char);
    }

    function finish() {
      quiz.hidden = true;
      showQuizResults(firstPassResults, banner);
      if (reinforcing) banner.textContent += ' · Закрепление завершено';
      restart.className = 'test-restart-btn';
      restart.focus({ preventScroll: true });
    }

    function advance() {
      if (!cards[index]?.attempt) return;
      pause();
      pending = false;
      index++;
      if (index === cards.length) {
        if (!reinforcing) firstPassResults = cards.map(({ attempt }) => attempt);
        const mistakes = cards.filter(({ attempt }) => !attempt.correct);
        if (!mistakes.length) {
          finish();
          return;
        }
        reinforcing = true;
        cards = shuffle(mistakes).map(({ item }) => createCard(item));
        index = 0;
      }
      renderCard(true);
    }

    function goBack() {
      if (index <= 0 || !cards[index]) return;
      pause();
      pending = false;
      const current = cards[index];
      if (!current.attempt) current.draft = input.value;
      index--;
      renderCard(false);
    }

    function showStart() {
      pause();
      pending = false;
      cards = [];
      index = 0;
      firstPassResults = [];
      reinforcing = false;
      composing = false;
      lastCompositionEnd = -Infinity;
      input.value = '';
      input.readOnly = false;
      input.removeAttribute('aria-invalid');
      feedback.replaceChildren();
      card.classList.remove('correct', 'wrong');
      hint.classList.remove('show');
      previous.disabled = true;
      next.disabled = true;
      check.disabled = true;
      startStatus.textContent = '';
      banner.textContent = '';
      banner.className = '';
      banner.parentElement.querySelector('.results-list')?.remove();
      element('quiz-round').hidden = true;
      element('quiz-start').hidden = false;
    }

    function createCard(item) {
      return { item, draft: '', hintOpen: false, attempt: null };
    }

    function start() {
      const requestedCount = Number(element('quiz-count').value);
      const count = [10, 25, 50].includes(requestedCount) ? requestedCount : 10;
      const selectedPool = element('quiz-pool').value;
      const pool = selectedPool === 'all' ? dictionary : dictionary.slice(-Number(selectedPool));
      if (!pool.length) {
        startStatus.textContent = 'В словаре пока нет слов для раунда.';
        return;
      }
      startStatus.textContent = '';
      cards = shuffle(pool).slice(0, Math.min(count, pool.length))
        .map(createCard);
      element('quiz-start').hidden = true;
      element('quiz-round').hidden = false;
      restart.className = 'test-restart-during';
      quiz.hidden = false;
      renderCard(false);
    }

    updateSoundButton();
    soundToggle.addEventListener('click', () => {
      soundEnabled = !soundEnabled;
      updateSoundButton();
      if (pending) playback.schedule(soundEnabled, cards[index].item.char);
    });
    speaker.addEventListener('click', () => speakChinese(cards[index].item.char));
    previous.addEventListener('click', goBack);
    next.addEventListener('click', advance);
    check.addEventListener('click', submit);
    hintLink.addEventListener('click', () => {
      const current = cards[index];
      current.hintOpen = !current.hintOpen;
      renderHint();
    });
    input.addEventListener('compositionstart', () => { composing = true; });
    input.addEventListener('compositionend', () => {
      composing = false;
      lastCompositionEnd = performance.now();
    });
    input.addEventListener('keydown', event => {
      if (event.key !== 'Enter' || composing || event.isComposing || event.keyCode === 229) return;
      // Enter, завершивший композицию IME, не проверяет и не перелистывает карточку.
      if (performance.now() - lastCompositionEnd <= 50) return;
      event.preventDefault();
      if (event.repeat) return;
      if (cards[index]?.attempt) advance();
      else submit();
    });
    for (const control of [soundToggle, speaker, previous, next, check, hintLink]) {
      control.addEventListener('pointerdown', event => {
        if (event.isPrimary && event.button === 0 && document.activeElement === input) event.preventDefault();
      });
    }
    element('quiz-start-btn').addEventListener('click', start);
    restart.addEventListener('click', showStart);
    return { showStart, pause, resume };
  }

  const forward = initializeMode();
  const reverse = initializeMode(true);
  function pause() {
    forward.pause();
    reverse.pause();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause();
    else {
      forward.resume();
      reverse.resume();
    }
  });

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

  return {
    showStart: suffix => (suffix === '2' ? reverse : forward).showStart(),
    pause,
    resume: panelId => {
      if (panelId === 'tab1') forward.resume();
      if (panelId === 'tab2') reverse.resume();
    }
  };
}

export { initializeWordPractice };
