import { validDictionaryWord } from './utils.js';

function createAiApi(config) {
  function requireConfiguration() {
    if (!config.aiApiUrl || !config.aiSiteId) throw new Error('Не указаны настройки DeepSeek.');
  }

  async function fetchWordOptions(query, direction, signal) {
    requireConfiguration();

    const url = new URL('/dictionary/lookup', config.aiApiUrl);
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal,
      body: JSON.stringify({ site: config.aiSiteId, query, direction })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(data?.code === 'TIMEOUT'
        ? 'Пожалуйста, повторите попытку'
        : data?.error || 'Не удалось получить перевод от DeepSeek. Попробуйте ещё раз.');
    }
    if (!Array.isArray(data?.options)) {
      throw new Error('DeepSeek вернул непонятный ответ. Попробуйте ещё раз.');
    }
    return data.options.filter(validDictionaryWord);
  }

  async function fetchPhotoWords(image, signal) {
    const response = await fetch(new URL('/dictionary/photo', config.aiApiUrl), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
      signal,
      body: JSON.stringify({ site: config.aiSiteId, image })
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(data?.error || 'Не удалось распознать фото. Попробуйте ещё раз.');
    return data;
  }

  return { requireConfiguration, fetchWordOptions, fetchPhotoWords };
}

export { createAiApi };
