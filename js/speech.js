import { makeElement } from './utils.js';
import { createScriptLoader } from './external-script.js';

const getResponsiveVoice = () => typeof window.responsiveVoice?.speak === 'function' && window.responsiveVoice;
const preloadSpeech = createScriptLoader('https://code.responsivevoice.org/responsivevoice.js', getResponsiveVoice);
let currentSpeech;

function speakChinese(text) {
  speakChineseWithCallback(text);
}

function speakChineseWithCallback(text, onEnd) {
  stopSpeech();
  const speech = {};
  currentSpeech = speech;
  const rate = 0.72;
  function finish() {
    if (currentSpeech !== speech) return;
    currentSpeech = undefined;
    onEnd?.();
  }
  function speakResponsive(voice) {
    speech.cancel = () => voice.cancel();
    voice.speak(text, 'Chinese Female', { rate, onend: finish });
  }
  const voice = getResponsiveVoice();
  if (voice) {
    speakResponsive(voice);
    return;
  }

  const loading = preloadSpeech();
  if (window.speechSynthesis && window.SpeechSynthesisUtterance) {
    // Keep the first native utterance inside the initiating gesture on iOS.
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    utterance.rate = rate;
    utterance.onend = utterance.onerror = finish;
    speech.cancel = () => speechSynthesis.cancel();
    speechSynthesis.speak(utterance);
  } else {
    loading.then(loadedVoice => {
      if (currentSpeech !== speech) return;
      if (loadedVoice) speakResponsive(loadedVoice);
      else finish();
    });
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
  const speech = currentSpeech;
  currentSpeech = undefined;
  speech?.cancel?.();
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

export { speakChinese, speakChineseWithCallback, makeSpeakButton, stopSpeech, createPlayback, preloadSpeech };
