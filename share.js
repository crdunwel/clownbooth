(() => {
  'use strict';

  const link = document.getElementById('share-url');
  const copy = document.getElementById('share-copy');
  const native = document.getElementById('share-native');
  const status = document.getElementById('share-status');
  const website = { title: 'Clown Booth', url: link.value };

  function selectLink(message) {
    link.hidden = false;
    link.focus();
    link.select();
    status.textContent = message;
  }

  copy.hidden = false;
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(website.url);
      link.hidden = true;
      status.textContent = 'Website link copied.';
    } catch {
      selectLink('Use your device’s Copy command for the selected link.');
    }
  });

  if (typeof navigator.share === 'function' &&
      (typeof navigator.canShare !== 'function' || navigator.canShare(website))) {
    native.hidden = false;
    native.addEventListener('click', async () => {
      link.hidden = true;
      status.textContent = '';
      try {
        await navigator.share(website);
      } catch (error) {
        if (error.name !== 'AbortError') {
          selectLink('Sharing is unavailable. Copy the selected website link instead.');
        }
      }
    });
  }
})();
