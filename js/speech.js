import { makeElement } from './utils.js';

function speakChinese(text) {
  if (typeof responsiveVoice !== 'undefined') {
    responsiveVoice.cancel();
    responsiveVoice.speak(text, 'Chinese Female', {rate: 0.72});
  } else if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.72;
    speechSynthesis.speak(u);
  }
}

function speakChineseWithCallback(text, onEnd) {
  if (typeof responsiveVoice !== 'undefined') {
    responsiveVoice.cancel();
    responsiveVoice.speak(text, 'Chinese Female', {rate: 0.72, onend: onEnd});
  } else if ('speechSynthesis' in window) {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.72;
    u.onend = onEnd;
    u.onerror = onEnd;
    speechSynthesis.speak(u);
  } else {
    onEnd();
  }
}

function makeSpeakButton(text, className) {
  const button = makeElement('button', className, '🔊');
  button.type = 'button';
  button.setAttribute('aria-label', 'Прослушать слово');
  button.addEventListener('click', () => speakChinese(text));
  return button;
}

function stopSpeech() {
  if (typeof responsiveVoice !== 'undefined') responsiveVoice.cancel();
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}

// Отмена звука/таймера делает устаревшие callbacks бездействующими.
function createPlayback({ speak, stop, setTimer, clearTimer, onAdvance, isActive }) {
  let version = 0, timer = null, pending = false, ownsAudio = false;
  function stopAudio() {
    if (!ownsAudio) return;
    ownsAudio = false;
    try { stop(); } catch (_) {}
  }
  function cancel() {
    version++;
    if (timer !== null) clearTimer(timer);
    timer = null;
    pending = false;
    stopAudio();
  }
  function schedule(enabled, char) {
    cancel();
    const current = version;
    pending = true;
    function advanceWhenVisible() {
      if (current !== version || !pending) return;
      pending = false;
      timer = null;
      if (isActive()) onAdvance();
    }
    if (!enabled) { timer = setTimer(advanceWhenVisible, 1005); return; }
    let finished = false;
    function done() {
      if (finished || current !== version) return;
      finished = true;
      if (timer !== null) clearTimer(timer);
      stopAudio();
      timer = setTimer(advanceWhenVisible, 505);
    }
    ownsAudio = true;
    timer = setTimer(done, 8000);
    try { speak(char, done); } catch (_) { done(); }
  }
  function play(char) {
    cancel();
    const current = version;
    ownsAudio = true;
    timer = setTimer(() => { if (current === version) cancel(); }, 8000);
    try {
      speak(char, () => {
        if (current !== version) return;
        if (timer !== null) clearTimer(timer);
        timer = null;
        ownsAudio = false;
      });
    } catch (_) { cancel(); }
  }
  return Object.freeze({ cancel, schedule, play, isPending: () => pending });
}

export { speakChinese, speakChineseWithCallback, makeSpeakButton, stopSpeech, createPlayback };
