function initializeNavigation(wordPractice) {
  // Подгоняем названия по ширине после загрузки шрифта и изменения экрана.
  const home = document.getElementById('home');
  const sectionMenu = document.querySelector('.tabs');
  let sectionLabelFontReady = false;

  function fitSectionLabels() {
    if (!sectionLabelFontReady || home.hidden) return;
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
    sectionMenu.classList.add('section-labels-ready');
  }

  async function prepareSectionLabelFont() {
    let fontLoaded = false;
    if (document.fonts) {
      let timeout;
      try {
        const font = document.fonts.load('400 20px "Reggae One"', sectionMenu.textContent);
        const deadline = new Promise(resolve => {
          timeout = setTimeout(() => resolve([]), 1500);
        });
        fontLoaded = (await Promise.race([font, deadline])).length > 0;
      } catch {
        // Use the system font if Reggae One cannot be loaded.
      } finally {
        clearTimeout(timeout);
      }
    }
    sectionMenu.classList.toggle('section-labels-fallback', !fontLoaded);
    sectionLabelFontReady = true;
    fitSectionLabels();
  }

  if ('ResizeObserver' in window) {
    const sectionMenuObserver = new ResizeObserver(fitSectionLabels);
    sectionMenuObserver.observe(sectionMenu);
  }
  window.addEventListener('resize', fitSectionLabels);
  prepareSectionLabelFont();

  // === TAB SWITCHING ===
  const initializedSections = new Set();
  const sectionNavigation = document.getElementById('section-navigation');
  const backToSectionsButton = document.getElementById('back-to-sections');
  const dictionaryMain = document.getElementById('dictionary-main');
  const dictionaryPanels = document.querySelectorAll('#tab6 > .dictionary-panel');
  const testMenu = document.getElementById('test-menu');
  const wordsMenu = document.getElementById('words-menu');
  const sentencesMenu = document.getElementById('sentences-menu');
  let lastSectionButton = null;

  function showDictionaryPanel(visiblePanel) {
    dictionaryPanels.forEach(panel => { panel.hidden = panel !== visiblePanel; });
  }

  dictionaryMain.querySelectorAll('.dictionary-panel-switch button').forEach(button => {
    const panel = document.getElementById(button.getAttribute('aria-controls'));
    const backButton = panel.querySelector('[aria-controls="dictionary-main"]');
    button.addEventListener('click', () => {
      showDictionaryPanel(panel);
      backButton.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
    backButton.addEventListener('click', () => {
      showDictionaryPanel(dictionaryMain);
      button.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  });

  backToSectionsButton.addEventListener('click', () => {
    const wordPanel = wordsMenu?.hidden
      && document.querySelector('#tab-words.active .word-panel:not([hidden])');
    const testPanel = testMenu?.hidden
      && document.querySelector('#tab7.active > section:not([hidden])');
    const activePanel = wordPanel || testPanel || (sentencesMenu?.hidden
      && document.querySelector('#tab9.active .sentences-wrap > section:not([hidden])'));
    if (activePanel) {
      const menu = wordPanel ? wordsMenu : testPanel ? testMenu : sentencesMenu;
      if (testPanel) testPanel.dispatchEvent(new Event('pause'));
      if (wordPanel) {
        wordPractice.pause();
        wordPanel.classList.remove('active');
      }
      activePanel.hidden = true;
      menu.hidden = false;
      menu.querySelector(`[aria-controls="${activePanel.id}"]`).focus({ preventScroll: true });
      window.scrollTo(0, 0);
      return;
    }

    wordPractice.pause();
    document.querySelectorAll('.tab-content:not(.word-panel)').forEach(section => {
      section.classList.remove('active');
    });
    document.querySelectorAll('.tab').forEach(button => {
      button.classList.remove('active');
      button.setAttribute('aria-expanded', 'false');
    });
    sectionNavigation.hidden = true;
    home.hidden = false;
    fitSectionLabels();
    if (lastSectionButton) lastSectionButton.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  });

  document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
      const sectionId = tab.dataset.tab;
      if (sectionId !== 'tab-words') wordPractice.pause();

      document.querySelectorAll('.tab').forEach(button => {
        const selected = button === tab;
        button.classList.toggle('active', selected);
        button.setAttribute('aria-expanded', String(selected));
      });

      document.querySelectorAll('.tab-content:not(.word-panel)').forEach(section => {
        section.classList.toggle('active', section.id === sectionId);
      });

      if (sectionId === 'tab6') showDictionaryPanel(dictionaryMain);
      lastSectionButton = tab;
      home.hidden = true;
      sectionNavigation.hidden = false;
      backToSectionsButton.focus({ preventScroll: true });
      window.scrollTo(0, 0);

    });
  });

  const wordPanels = document.querySelectorAll('#tab-words .word-panel');
  wordsMenu?.querySelectorAll('[data-word-panel]').forEach(button => {
    button.addEventListener('click', () => {
      const panelId = button.dataset.wordPanel;
      const panel = document.getElementById(panelId);
      if (panel.hidden) wordPractice.pause();

      wordsMenu.hidden = true;
      wordPanels.forEach(item => {
        const selected = item === panel;
        item.hidden = !selected;
        item.classList.toggle('active', selected);
      });
      if (!initializedSections.has(panelId)) {
        wordPractice.showStart(panelId === 'tab2' ? '2' : '');
        initializedSections.add(panelId);
      }

      panel.focus({ preventScroll: true });
      window.scrollTo(0, 0);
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
