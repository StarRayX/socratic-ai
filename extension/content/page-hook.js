/*
 * Runs in the page's own JavaScript world (manifest "world": "MAIN").
 * Sites like Gemini open their upload dialog from a file <input> that is never added to the page,
 * so the content script can't see its change event. This hook notices files chosen through such
 * inputs (and the File System Access picker) and hands them to the content script.
 */
(() => {
  if (window.__socraticAIHook) return;
  window.__socraticAIHook = true;
  const post = files => {
    const list = [...(files || [])];
    if (list.length) window.postMessage({ __socraticAI: 'files', files: list }, location.origin);
  };
  const watch = input => {
    if (input.type !== 'file' || input.__socraticAIWatched) return;
    input.__socraticAIWatched = true;
    input.addEventListener('change', () => post(input.files));
  };
  const proto = HTMLInputElement.prototype;
  for (const name of ['click', 'showPicker']) {
    const original = proto[name];
    if (typeof original !== 'function') continue;
    proto[name] = function (...args) { watch(this); return original.apply(this, args); };
  }
  if (typeof window.showOpenFilePicker === 'function') {
    const original = window.showOpenFilePicker;
    window.showOpenFilePicker = async function (...args) {
      const handles = await original.apply(this, args);
      Promise.all(handles.map(h => h.getFile())).then(post, () => {});
      return handles;
    };
  }
})();
