function readConfig() {
  const config = window.TRAINER_CONFIG;
  if (!config || !config.title || !config.customWordsKey || !config.sharedCacheKey) {
    document.body.textContent = 'Не удалось загрузить настройки сайта. Проверьте site-config.js.';
    throw new Error('Missing site-config.js');
  }
  document.title = config.title;
  return config;
}

export { readConfig };
