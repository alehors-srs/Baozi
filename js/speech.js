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

export { speakChinese, speakChineseWithCallback, makeSpeakButton, stopSpeech };
