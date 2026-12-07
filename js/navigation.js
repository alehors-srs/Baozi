import { preloadSpeech, stopSpeech } from './speech.js';

const SPEAKING_SECTIONS = new Set(['tab-words', 'tab7', 'tab10', 'tab6', 'tab8', 'tab9']);

function initializeNavigation(wordPractice) {
  // Подгоняем названия по ширине после загрузки шрифта и изменения экрана.
  const home = document.getElementById('home');
  const sectionMenu = document.querySelector('.tabs');
  let sectionLabelFrame = null;

  function fitSectionLabels() {
    if (home.hidden) return;
    sectionMenu.querySelectorAll('.tab').forEach(button => {
      const label = button.querySelector('.tab-label');
      if (!label) return;
      label.style.fontSize = '';
      const style = getComputedStyle(button);
      const available = button.clientWidth
        - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 1;
      const width = label.getBoundingClientRect().width;
      if (available > 0 && width > available) {
        const baseSize = parseFloat(getComputedStyle(label).fontSize);
        label.style.fontSize = (Math.floor(baseSize * available / width * 100) / 100) + 'px';
      }
    });
  }

  function scheduleSectionLabelFit() {
    if (sectionLabelFrame !== null) cancelAnimationFrame(sectionLabelFrame);
    sectionLabelFrame = requestAnimationFrame(() => {
      sectionLabelFrame = null;
      fitSectionLabels();
    });
  }

  scheduleSectionLabelFit();
  if ('ResizeObserver' in window) {
    const sectionMenuObserver = new ResizeObserver(scheduleSectionLabelFit);
    sectionMenuObserver.observe(sectionMenu);
  }
  window.addEventListener('resize', scheduleSectionLabelFit);
  if (document.fonts) {
    document.fonts.ready.then(scheduleSectionLabelFit);
    document.fonts.addEventListener('loadingdone', scheduleSectionLabelFit);
  }

  // === TAB SWITCHING ===
  const initializedSections = new Set();
  const sectionNavigation = document.getElementById('section-navigation');
  const backToSectionsButton = document.getElementById('back-to-sections');
  let lastSectionButton = null;
  let activeWordPanel;

  document.addEventListener('visibilitychange', () => { if (document.hidden) stopSpeech(); });
  window.addEventListener('pagehide', () => stopSpeech());

  backToSectionsButton.addEventListener('click', () => {
    wordPractice.pause();
    stopSpeech();
    document.querySelectorAll('.tab-content:not(.word-panel)').forEach(section => {
      section.classList.remove('active');
    });
    document.querySelectorAll('.tab').forEach(button => {
      button.classList.remove('active');
      button.setAttribute('aria-expanded', 'false');
    });
    sectionNavigation.hidden = true;
    home.hidden = false;
    scheduleSectionLabelFit();
    if (lastSectionButton) lastSectionButton.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const sectionId = tab.dataset.tab;
      if (sectionId !== 'tab-words') wordPractice.pause();
      if (tab !== lastSectionButton) stopSpeech();
      if (SPEAKING_SECTIONS.has(sectionId)) void preloadSpeech();

      document.querySelectorAll('.tab').forEach(button => {
        const selected = button === tab;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-expanded', String(selected));
      });

      document.querySelectorAll('.tab-content:not(.word-panel)').forEach(section => {
        section.classList.toggle('active', section.id === sectionId);
      });

      if (sectionId === 'tab-words') wordPractice.resume(activeWordPanel);
      lastSectionButton = tab;
      home.hidden = true;
      sectionNavigation.hidden = false;
      backToSectionsButton.focus({ preventScroll: true });
      window.scrollTo(0, 0);

    });
  });

  // Подразделы слов сохраняют выбранный режим и независимый прогресс.
  const wordPanelButtons = [...document.querySelectorAll('[data-word-panel]')];
  wordPanelButtons.forEach(button => {
    button.addEventListener('click', () => {
      const panelId = button.dataset.wordPanel;
      if (panelId !== activeWordPanel) wordPractice.pause();
      activeWordPanel = panelId;
      wordPanelButtons.forEach(item => {
        const selected = item === button;
        const panel = document.getElementById(item.dataset.wordPanel);
        item.setAttribute('aria-pressed', String(selected));
        panel.hidden = !selected;
        panel.classList.toggle('active', selected);
      });
      if (!initializedSections.has(panelId)) {
        wordPractice.showStart(panelId === 'tab2' ? '2' : '');
        initializedSections.add(panelId);
      }
      wordPractice.resume(panelId);
    });
  });

  function scrollPageToEdge(toBottom) {
    const page = document.scrollingElement || document.documentElement;
    const reduceMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;

    window.scrollTo({
      top: toBottom ? page.scrollHeight : 0,
      behavior: reduceMotion ? 'instant' : 'smooth'
    });
  }

  document.getElementById('page-scroll-up').addEventListener('click', () => {
    scrollPageToEdge(false);
  });

  document.getElementById('page-scroll-down').addEventListener('click', () => {
    scrollPageToEdge(true);
  });
}

export { initializeNavigation };
