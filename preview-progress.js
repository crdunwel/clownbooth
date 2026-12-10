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
    if (active?.signal === signal && title.textContent !== label) title.textContent = label;
  }

  function render(signal, label, onPercent, started) {
    start(signal, label, started);
    let trackingPass = false;
    function update(done, total, tracking) {
      if (active?.signal !== signal || total < 1) return;
      phase(signal, tracking ? 'Tracking faces' : label);
      // A cached fit goes straight to painting. A fresh fit visits each frame twice.
      const visits = done + (trackingPass && !tracking ? total : 0);
      bar.max = trackingPass ? total * 2 : total;
      bar.value = visits;
      count.textContent = done + ' / ' + total;
      onPercent(Math.floor(100 * visits / bar.max));
    }
    return {
      onTracking(done, total) { trackingPass = true; update(done, total, true); },
      onFrame(done, total) { update(done, total, false); }
    };
  }

  window.ClownPreviewProgress = {start, phase, render, finish};
})();
