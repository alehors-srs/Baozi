function createScriptLoader(src, getLibrary) {
  let pending;
  return function load() {
    if (pending) return pending;
    const library = getLibrary();
    if (library) return Promise.resolve(library);

    pending = new Promise(resolve => {
      const script = document.createElement('script');
      script.src = src;
      const timeout = setTimeout(() => finish(), 5000);
      function finish(result) {
        clearTimeout(timeout);
        script.onload = script.onerror = null;
        if (!result) script.remove();
        resolve(result);
      }
      script.onload = () => finish(getLibrary());
      script.onerror = () => finish();
      document.head.appendChild(script);
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

export { createScriptLoader };
