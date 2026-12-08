(() => {
  'use strict';

  const dialog = document.getElementById('share-dialog');
  const open = document.getElementById('share-open');
  const link = document.getElementById('share-url');
  const copy = document.getElementById('share-copy');
  const native = document.getElementById('share-native');
  const status = document.getElementById('share-status');
  const hint = document.getElementById('share-hint');
  const fullHint = hint.textContent;
  const website = { title: 'Clown Booth', url: link.value };

  function fitHint() {
    if (!dialog.open) return;
    hint.textContent = fullHint;
    const text = document.createRange();
    text.selectNodeContents(hint);
    if (text.getClientRects().length > 1) hint.textContent = 'Paste the link into Discord or Messenger.';
  }
  new ResizeObserver(fitHint).observe(hint);

  open.disabled = false;
  open.addEventListener('click', () => {
    const preview = document.getElementById('share-preview');
    if (preview) preview.replaceWith(preview.content);
    link.hidden = true;
    status.textContent = '';
    dialog.showModal();
    fitHint();
    copy.focus({ preventScroll: true });
  });
  document.getElementById('share-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => open.focus({ preventScroll: true }));

  function selectLink(message) {
    if (!dialog.open) return;
    link.hidden = false;
    link.focus();
    link.select();
    status.textContent = message;
  }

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
