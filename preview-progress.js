(() => {
  const card = document.getElementById('preview-progress');
  const title = document.getElementById('progress-phase');
  const count = document.getElementById('progress-count');
  const bar = document.getElementById('progress-bar');
  let active;

  function finish(signal) {
    if (!active || active.signal !== signal) return;
    clearTimeout(active.timer);
    signal.removeEventListener('abort', active.abort);
    active = null;
    card.hidden = true;
  }

  function start(signal, label, started = performance.now()) {
    const elapsed = performance.now() - started;
    if (signal.aborted) return;
    if (active) finish(active.signal);
    const abort = () => finish(signal);
    active = {signal, abort};
    signal.addEventListener('abort', abort, {once:true});
    title.textContent = label;
    count.textContent = '';
    bar.removeAttribute('value');
    if (elapsed >= 3000) card.hidden = false;
    else active.timer = setTimeout(() => { card.hidden = false; }, 3000 - elapsed);
  }

  function phase(signal, label) {
    if (active?.signal === signal) title.textContent = label;
  }

  function frame(signal, done, total) {
    if (active?.signal !== signal || total < 1) return;
    bar.max = total;
    bar.value = done;
    count.textContent = done + ' / ' + total;
  }

  window.ClownPreviewProgress = {start, phase, frame, finish};
})();
