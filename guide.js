(() => {
  const guide = document.getElementById('guide');
  const tabs = [...guide.querySelectorAll('[role="tab"]')];
  const next = document.getElementById('guide-next');
  const opener = document.getElementById('help-open');
  let step = 0;

  function select(index) {
    if (index !== step && next.classList.contains('show-cue')) {
      // The footer persists across tabs. Clear its old animations before
      // starting the next cue and revealing the new panel in one style update.
      next.classList.remove('show-cue');
      void next.offsetWidth;
    }
    step = index;
    tabs.forEach((tab, i) => {
      const selected = i === index;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      panel.hidden = !selected;
      if (!selected) return;
      // Reuse the editor's versioned URLs (or embedded offline images).
      for (const img of panel.querySelectorAll('img:not([src])')) {
        const art = img.dataset.art;
        if (art === 'portrait') img.src = document.querySelector('meta[name="sample-portrait"]').content;
        else if (art === 'print') img.src = document.getElementById('sample-print').src;
        else img.src = document.querySelector('#look-cards [data-look="' + art + '"] img').src;
      }
    });
    const last = step === tabs.length - 1;
    next.textContent = last ? 'Got it' : 'Next →';
    next.classList.toggle('show-cue', !last);
  }

  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => select(i));
    tab.addEventListener('keydown', event => {
      let target;
      if (event.key === 'ArrowRight') target = (i + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') target = (i + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') target = 0;
      else if (event.key === 'End') target = tabs.length - 1;
      else return;
      event.preventDefault();
      select(target);
      tabs[target].focus();
    });
  }
  next.addEventListener('click', () => {
    if (step === tabs.length - 1) return guide.close();
    select(step + 1);
    tabs[step].focus();
  });
  guide.addEventListener('close', () => {
    if (guide.open) return;
    if (!document.querySelector('dialog[open]')) opener.focus({preventScroll:true});
  });
  opener.addEventListener('click', () => {
    select(0);
    tabs[0].focus({preventScroll:true});
  });
})();
