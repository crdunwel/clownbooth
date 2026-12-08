(() => {
  'use strict';

  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const android = /Android/i.test(navigator.userAgentData?.platform || '') || /Android/i.test(navigator.userAgent);
  const mobile = ios || android;
  const el = name => document.getElementById('save-media-' + name);
  const dialog = el('dialog');
  const preview = el('preview');
  const video = el('video');
  const share = el('share');
  const download = el('download');
  const status = el('status');
  let current = null;

  function downloadFile(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  function release() {
    if (!current) return;
    const { url, downloading } = current;
    preview.removeAttribute('src');
    if (video.hasAttribute('src')) {
      video.pause();
      video.removeAttribute('src');
      video.load();
    }
    download.removeAttribute('href');
    current = null;
    // Leave a clicked download URL alive while the browser takes ownership.
    if (downloading) setTimeout(() => URL.revokeObjectURL(url), 60000);
    else URL.revokeObjectURL(url);
  }

  function deliver(blob, filename, trigger) {
    if (!blob?.size) throw new Error('The exported file is empty.');
    if (!mobile || !dialog.showModal) {
      downloadFile(blob, filename);
      return 'download';
    }

    release();
    let file = null;
    try {
      const candidate = new File([blob], filename, { type: blob.type });
      if (typeof navigator.share === 'function' && navigator.canShare?.({ files: [candidate] })) file = candidate;
    } catch { /* The preview and file download also work without native sharing. */ }
    const url = URL.createObjectURL(file || blob);
    current = { file, url, trigger, downloading: false };
    const isVideo = blob.type.startsWith('video/');
    preview.hidden = isVideo;
    video.hidden = !isVideo;
    if (isVideo) video.src = url;
    else {
      preview.alt = blob.type === 'image/gif' ? 'Your animated Clown Booth Polaroid' : 'Your finished Clown Booth image';
      preview.src = url;
    }
    download.href = url;
    download.download = filename;
    share.hidden = !file;
    share.disabled = false;
    status.textContent = '';
    el('title').textContent = ios ? 'Save to Photos' : 'Save to gallery';
    if (isVideo) {
      el('help').textContent = file
        ? (ios ? 'Choose Save Video in the share sheet to add it to Photos.' : 'Choose a gallery app in the share sheet, or download the MP4.')
        : 'Choose Download file to save the MP4.';
    } else if (ios) {
      el('help').textContent = file
        ? 'Choose Save Image in the share sheet, or touch and hold the image to save it.'
        : 'Touch and hold the image, then choose Save to Photos or Save Image.';
    } else {
      el('help').textContent = file
        ? 'Choose Photos or Gallery in the share sheet if offered. You can also touch and hold the image to download it.'
        : 'Touch and hold the image to download it. Look for it in your gallery’s Downloads folder.';
    }
    if (!dialog.open) dialog.showModal();
    return 'preview';
  }

  share.addEventListener('click', async () => {
    const item = current;
    if (!item?.file || share.disabled) return;
    share.disabled = true;
    status.textContent = '';
    try {
      // Start the native sheet directly from this tap, after encoding has finished.
      await navigator.share({ files: [item.file] });
    } catch (error) {
      if (current === item && error?.name !== 'AbortError') {
        status.textContent = 'The share sheet couldn’t open. Choose Download file to save it.';
      }
    } finally {
      if (current === item) share.disabled = false;
    }
  });
  download.addEventListener('click', () => { if (current) current.downloading = true; });
  el('close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    // A new save can open before the previous close event is dispatched.
    if (dialog.open) return;
    const trigger = current?.trigger;
    release();
    if (trigger?.isConnected && trigger.getClientRects().length && !trigger.disabled) {
      trigger.focus({ preventScroll: true });
    }
  });

  window.ClownSave = { mobile, deliver };
})();
