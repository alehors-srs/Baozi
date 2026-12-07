import { makeElement } from './utils.js';
import { createScriptLoader } from './external-script.js';

const RATE = 0.72;
const VOICE = 'Chinese Female';
const START_TIMEOUT = 4000;
const READY_TIMEOUT = 2000;
const READY_EVENT = 'ResponsiveVoice_OnReady';

function getResponsiveVoice() {
  const voice = window.responsiveVoice;
  if (typeof voice?.speak === 'function' && typeof voice.cancel === 'function') return voice;
}

const loadResponsiveVoice = createScriptLoader('https://code.responsivevoice.org/responsivevoice.js', getResponsiveVoice);

// ResponsiveVoice can expose speak() before its voice mapping is ready.
function isVoiceReady(voice) {
  return voice && voice.rvsMapped !== false;
}

let loading;
function preloadSpeech() {
  const voice = getResponsiveVoice();
  if (isVoiceReady(voice)) return Promise.resolve(voice);
  if (!loading) {
    loading = loadResponsiveVoice().then(loaded => {
      if (!loaded || isVoiceReady(loaded)) return loaded;
      // The legacy script registers a DOMContentLoaded handler when loaded after that event.
      if (document.readyState === 'complete' && loaded.is_bundle === undefined) loaded.init?.();
      if (isVoiceReady(loaded)) return loaded;
      return new Promise(resolve => {
        function finish() {
          clearTimeout(timer);
          window.removeEventListener(READY_EVENT, finish);
          resolve(isVoiceReady(loaded) ? loaded : undefined);
        }
        const timer = setTimeout(finish, READY_TIMEOUT);
        window.addEventListener(READY_EVENT, finish);
      });
    }).catch(() => undefined).finally(() => { loading = undefined; });
  }
  return loading;
}

let currentSpeech;

function speakChinese(text, owner) {
  return speakChineseWithCallback(text, undefined, owner);
}

function speakChineseWithCallback(text, onEnd, owner) {
  stopSpeech();
  const speech = { owner };
  let attempt;
  let timer;
  currentSpeech = speech;

  function clearAttempt(cancelAudio) {
    clearTimeout(timer);
    const previous = attempt;
    attempt = undefined;
    if (cancelAudio && previous) {
      try { previous.cancel(); } catch (_) {}
    }
  }
  function cancel() {
    if (currentSpeech !== speech) return;
    currentSpeech = undefined;
    clearAttempt(true);
  }
  speech.cancel = cancel;

  function finish() {
    if (currentSpeech !== speech) return;
    currentSpeech = undefined;
    clearAttempt(false);
    onEnd?.();
  }

  function play(start, stop, onFailure) {
    const playing = { cancel: stop };
    attempt = playing;
    let started = false;
    function failed() {
      if (attempt !== playing) return;
      clearAttempt(true);
      if (started) finish();
      else onFailure();
    }
    timer = setTimeout(failed, START_TIMEOUT);

    function onStart() {
      if (attempt !== playing || started) return;
      started = true;
      clearTimeout(timer);
      timer = setTimeout(failed, Math.max(8000, text.length * 400));
    }

    let result;
    try {
      result = start({
        rate: RATE,
        onstart: onStart,
        onend: () => { if (attempt === playing) finish(); },
        onerror: failed
      });
    } catch (_) {
      failed();
      return;
    }
    if (result === false) failed();
  }

  function speakNative() {
    const { speechSynthesis, SpeechSynthesisUtterance } = window;
    if (!speechSynthesis || !SpeechSynthesisUtterance) {
      finish();
      return;
    }
    play(options => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = 'zh-CN';
      Object.assign(utterance, options);
      speechSynthesis.speak(utterance);
    }, () => speechSynthesis.cancel(), finish);
  }

  function speakResponsive(voice) {
    let options;
    play(callbacks => {
      options = callbacks;
      // Section controls can suppress the mouse event used by the vendor's gesture hook.
      if (voice.rvsMapped === true && !voice.click_event_detected && window.navigator?.userActivation?.isActive) {
        voice.clickEvent?.();
      }
      return voice.speak(text, VOICE, options);
    }, () => {
      // A mobile permission prompt can replay its queued request even after cancel().
      if (voice.scheduledSpeak?.parameters === options) voice.scheduledSpeak = null;
      voice.cancel();
    }, speakNative);
  }

  const voice = getResponsiveVoice();
  if (isVoiceReady(voice)) {
    speakResponsive(voice);
  } else {
    preloadSpeech().then(loaded => {
      if (currentSpeech !== speech) return;
      if (loaded) speakResponsive(loaded);
      else speakNative();
    });
  }
  return cancel;
}

function makeSpeakButton(text, className, play = speakChinese) {
  const button = makeElement('button', className, '🔊');
  button.type = 'button';
  button.setAttribute('aria-label', 'Прослушать слово');
  button.addEventListener('click', () => play(text, button));
  return button;
}

function stopSpeech(container) {
  if (!container || (currentSpeech?.owner && container.contains(currentSpeech.owner))) {
    currentSpeech?.cancel();
  }
}

function createPlayback({
  speak = speakChineseWithCallback, setTimer = setTimeout, clearTimer = clearTimeout,
  onAdvance, isActive, feedbackDelay = 1005, afterSpeechDelay = 505
}) {
  let audio;
  let transition;

  function stopAudio() {
    const previous = audio;
    audio = undefined;
    previous?.cancel?.();
  }

  function cancel() {
    if (transition) clearTimer(transition.timer);
    transition = undefined;
    stopAudio();
  }

  function queueAdvance(request, delay) {
    request.timer = setTimer(() => {
      if (transition !== request) return;
      transition = undefined;
      if (isActive()) onAdvance();
    }, delay);
  }

  function playAudio(char, onEnd) {
    stopAudio();
    const request = {};
    audio = request;
    function done() {
      if (audio !== request) return;
      audio = undefined;
      onEnd?.();
    }
    request.cancel = speak(char, done);
  }

  function schedule(enabled, char) {
    cancel();
    const request = { enabled };
    transition = request;
    if (enabled) playAudio(char, () => queueAdvance(request, afterSpeechDelay));
    else queueAdvance(request, feedbackDelay);
  }

  function play(char, preserveAdvance = false) {
    if (!preserveAdvance) cancel();
    const request = transition;
    if (request?.enabled) {
      clearTimer(request.timer);
      playAudio(char, () => queueAdvance(request, afterSpeechDelay));
    } else {
      playAudio(char);
    }
  }

  return Object.freeze({ cancel, schedule, play, isPending: () => !!transition });
}

export { speakChinese, speakChineseWithCallback, makeSpeakButton, stopSpeech, createPlayback, preloadSpeech };
