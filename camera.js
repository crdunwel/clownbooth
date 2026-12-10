(() => {
  'use strict';

  const el = name => document.getElementById('camera-' + name);
  const dialog = el('dialog');
  const video = el('video');
  const overlay = el('paint');
  const look = el('look');
  const ink = '#302b23', paper = '#fff8e9', red = '#ad382d';
  let session = null;
  let opener = null;

  function active(s) { return session === s && dialog.open; }
  function status(message) {
    if (el('status').textContent !== message) el('status').textContent = message;
  }
  function canvas(width, height) {
    const image = document.createElement('canvas');
    image.width = width;
    image.height = height;
    return image;
  }
  function stopLive(s) {
    s.live = false;
    clearTimeout(s.trackTimer);
    clearTimeout(s.countTimer);
    if (s.stream) {
      for (const track of s.stream.getTracks()) track.stop();
      if (video.srcObject === s.stream) {
        video.pause();
        video.srcObject = null;
      }
      s.stream = null;
    }
    if (s.usedModel) {
      s.usedModel = false;
      window.ClownMesh?.closeVideo?.();
    }
    s.work = s.matched = null;
    s.faces = [];
    overlay.width = overlay.height = 1;
    el('count').hidden = true;
  }
  function dispose() {
    if (!session) return;
    const previous = session;
    session = null;
    stopLive(previous);
    previous.shots.length = 0;
    el('strip').width = el('strip').height = 1;
  }
  function failed(s, message) {
    if (!active(s)) return;
    s.phase = 'error';
    stopLive(s);
    s.shots.length = 0;
    el('shutter').hidden = true;
    el('retry').hidden = false;
    look.disabled = true;
    status(message);
  }
  function explain(error) {
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError')
      return 'Camera access is off. Allow the camera in your browser settings and retry, or close the booth to upload a photo.';
    if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError')
      return 'No camera was found. Connect a camera and retry, or close the booth to upload a photo.';
    if (error?.name === 'NotReadableError')
      return 'The camera is busy. Close other apps using it and retry.';
    return 'The camera couldn’t start. Retry or close the booth to upload a photo.';
  }

  function drawPaint(ctx, faces, source, overlayOnly) {
    for (const face of faces) {
      window.ClownPaint.draw(ctx, face.anchors, look.value, 0.95, face.sizes || {}, face, source, overlayOnly);
    }
  }
  function paintOverlay(s) {
    const ctx = overlay.getContext('2d');
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    drawPaint(ctx, s.faces, s.matched, true);
  }
  function readyMessage(s) {
    if (s.phase !== 'ready') return;
    if (s.modelFailed) status('Tracking is unavailable. Start strip still takes three photos without makeup.');
    else if (s.faces[0]?.profile) status('Press Space or choose Start strip.');
    else if (s.faces.length) status('Wink one eye, press Space, or choose Start strip. You can change looks between shots.');
    else if (!s.hasResult) status('Finding faces on your device. Shots taken before tracking starts will be unpainted.');
    else status('Face the camera for makeup, or choose Start strip to take three photos.');
  }
  function checkWink(s, face, now) {
    if (s.phase !== 'ready' || !face || face.profile) {
      s.armed = false;
      s.winkAt = 0;
      return;
    }
    const l = face.blinkLeft, r = face.blinkRight;
    if (!Number.isFinite(l) || !Number.isFinite(r)) return;
    if (l < 0.35 && r < 0.35) {
      const winked = s.armed && s.winkAt && now - s.winkAt < 1500;
      s.winkAt = 0;
      s.armed = true;
      if (winked) startStrip(s);
    } else if (l > 0.48 && r > 0.48) {
      // A natural two-eye blink must never start the shutter.
      s.armed = false;
      s.winkAt = 0;
    } else if (s.armed && !s.winkAt && Math.max(l, r) > 0.60 && Math.min(l, r) < 0.33) {
      s.winkAt = now;
    }
  }
  function sizeFrames(s) {
    if (!video.videoWidth || !video.videoHeight) return;
    const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (s.work?.width === width && s.work.height === height) return;
    overlay.width = width;
    overlay.height = height;
    el('stage').style.setProperty('--camera-ratio', width / height);
    s.work = canvas(width, height);
    s.matched = canvas(width, height);
    s.faces = [];
    s.hasResult = false;
    s.armed = false;
    s.winkAt = 0;
  }
  async function track(s) {
    if (!active(s) || !s.live) return;
    const now = performance.now();
    try {
      const frame = s.work;
      frame.getContext('2d').drawImage(video, 0, 0, frame.width, frame.height);
      s.usedModel = true;
      const detections = await window.ClownMesh.detect(frame, 'VIDEO', now);
      const faces = window.ClownPhoto.profileFacesFromMesh(detections, frame.width, frame.height);
      if (!active(s) || !s.live) return;
      // Keep the last analyzed frame with its own coordinates for a moving sitter.
      // The first inference can include a long model download, so skip stale results.
      if (frame === s.work && performance.now() - now < 1000) {
        [s.matched, s.work] = [s.work, s.matched];
        s.faces = faces;
        s.matchedAt = now;
        s.hasResult = true;
        paintOverlay(s);
        readyMessage(s);
        checkWink(s, faces[0], now);
      }
      s.trackTimer = setTimeout(() => track(s), Math.max(24, 95 - (performance.now() - now)));
    } catch {
      if (!active(s) || !s.live) return;
      s.modelFailed = true;
      s.faces = [];
      paintOverlay(s);
      readyMessage(s);
    }
  }

  async function startCamera() {
    dispose();
    const s = { phase: 'opening', shots: [], faces: [], armed: false, winkAt: 0, matchedAt: 0 };
    session = s;
    el('live-panel').hidden = false;
    el('result').hidden = true;
    el('retry').hidden = true;
    el('shutter').hidden = false;
    el('shutter').disabled = true;
    el('count').hidden = true;
    look.disabled = false;
    el('stage').style.removeProperty('--camera-ratio');
    el('title').focus({ preventScroll: true });
    status('Allow camera access to open the booth.');
    if (!navigator.mediaDevices?.getUserMedia) {
      failed(s, 'Camera access is unavailable here. Open the booth in a browser with camera access, or upload a photo.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false, video: { facingMode: { ideal: 'user' }, width: { ideal: 960 }, height: { ideal: 720 } }
      });
      if (!active(s)) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      s.stream = stream;
      for (const track of stream.getVideoTracks()) {
        track.addEventListener('ended', () => {
          if (s.stream === stream) failed(s, 'The camera disconnected. Reconnect it and retry.');
        });
      }
      video.srcObject = stream;
      await video.play();
      if (!active(s) || s.stream !== stream) return;
      if (!video.videoWidth || !video.videoHeight) throw new Error('Camera frame missing');
      sizeFrames(s);
      s.phase = 'ready';
      s.live = true;
      el('shutter').disabled = false;
      readyMessage(s);
      track(s);
    } catch (error) {
      if (s.phase === 'opening') failed(s, explain(error));
    }
  }

  function takePhoto(s) {
    const shot = canvas(overlay.width, overlay.height);
    const ctx = shot.getContext('2d');
    const matched = s.hasResult && performance.now() - s.matchedAt < 750 && !s.modelFailed;
    const faces = matched ? s.faces : [];
    ctx.translate(shot.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(matched && faces.length ? s.matched : video, 0, 0, shot.width, shot.height);
    drawPaint(ctx, faces, s.matched, false);
    s.shots.push({ image: shot, label: faces.length ? look.selectedOptions[0].text : 'Unpainted' });
  }
  function printStrip(s) {
    const strip = el('strip');
    const width = 720, margin = 26, imageW = width - 2 * margin, top = 98, caption = 40;
    const first = s.shots[0].image;
    const imageH = Math.round(imageW / Math.max(0.72, Math.min(2.15, first.width / first.height)));
    strip.width = width;
    strip.height = top + (imageH + caption) * 3 + 58;
    const ctx = strip.getContext('2d');
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, width, strip.height);
    ctx.fillStyle = red;
    ctx.fillRect(margin, 18, imageW, 3);
    ctx.textAlign = 'center';
    ctx.font = 'bold 43px Georgia, serif';
    ctx.fillStyle = ink;
    ctx.fillText('Clown Booth', width / 2, 63);
    ctx.font = 'bold 15px Arial, sans-serif';
    ctx.fillText('PHOTO STRIP', width / 2, 85);
    s.shots.forEach(({ image, label }, index) => {
      const y = top + index * (imageH + caption);
      const scale = Math.min(imageW / image.width, imageH / image.height);
      const w = image.width * scale, h = image.height * scale;
      ctx.fillStyle = ink;
      ctx.fillRect(margin, y, imageW, imageH);
      ctx.drawImage(image, margin + (imageW - w) / 2, y + (imageH - h) / 2, w, h);
      ctx.font = 'bold 18px Arial, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('0' + (index + 1) + ' / 03', margin, y + imageH + 26);
      ctx.textAlign = 'right';
      ctx.fillText(label, width - margin, y + imageH + 26);
    });
    ctx.fillStyle = red;
    ctx.fillRect(margin, strip.height - 51, imageW, 2);
    ctx.textAlign = 'center';
    ctx.font = 'bold 23px Georgia, serif';
    ctx.fillText('clownbooth.com', width / 2, strip.height - 19);
  }
  function finishStrip(s) {
    s.phase = 'done';
    stopLive(s);
    printStrip(s);
    const captured = new Date();
    const localTime = new Date(captured.getTime() - captured.getTimezoneOffset() * 60000)
      .toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '-');
    const shotLooks = new Set(s.shots.map(shot => shot.label));
    s.filename = window.ClownSave.filename(localTime, shotLooks.size === 1 ? s.shots[0].label : '', 'strip');
    s.shots.length = 0;
    el('live-panel').hidden = true;
    el('result').hidden = false;
    el('download').disabled = false;
    status('Your three-shot strip is ready. The camera is off.');
    el('title').focus({ preventScroll: true });
  }

  const saveStrip = el('download');
  if (window.ClownSave.mobile) saveStrip.textContent = 'Save strip';
  saveStrip.addEventListener('click', async () => {
    const s = session;
    if (!s || s.phase !== 'done') return;
    saveStrip.disabled = true;
    try {
      const strip = el('strip');
      if (!s.stripBlob) {
        s.stripBlob = await new Promise(resolve => strip.toBlob(resolve, 'image/png'));
        if (!s.stripBlob && active(s)) {
          // Some browsers can still serialize a PNG through a data URL.
          const response = await fetch(strip.toDataURL('image/png'));
          s.stripBlob = await response.blob();
        }
      }
      if (active(s)) window.ClownSave.deliver(s.stripBlob, s.filename, saveStrip);
    } catch {
      if (active(s)) status('Couldn’t save the strip. Try again.');
    } finally {
      if (active(s)) saveStrip.disabled = false;
    }
  });
  function countShot(s) {
    if (!active(s) || s.phase !== 'shooting') return;
    const number = s.shots.length + 1;
    const deadline = performance.now() + 3000;
    el('shot-number').textContent = 'Shot ' + number + ' of 3';
    status('Shot ' + number + ' of 3 in three seconds.');
    const tick = () => {
      if (!active(s) || s.phase !== 'shooting') return;
      const remaining = deadline - performance.now();
      el('seconds').textContent = Math.max(1, Math.ceil(remaining / 1000));
      if (remaining > 0) {
        s.countTimer = setTimeout(tick, Math.min(remaining, 150));
        return;
      }
      try {
        takePhoto(s);
        if (s.shots.length === 3) finishStrip(s);
        else countShot(s);
      } catch { failed(s, 'The camera frame couldn’t be saved. Retry the camera to take a fresh strip.'); }
    };
    tick();
  }
  function startStrip(s) {
    if (!s || !active(s) || s.phase !== 'ready') return;
    s.phase = 'shooting';
    el('shutter').disabled = true;
    el('count').hidden = false;
    countShot(s);
  }
  function dismiss() {
    dispose();
    dialog.close();
  }
  el('shutter').addEventListener('click', () => startStrip(session));
  video.addEventListener('resize', () => { if (session?.live) sizeFrames(session); });
  dialog.addEventListener('keydown', event => {
    if (event.code === 'Space' && !event.repeat && session?.phase === 'ready' &&
        !event.target.closest('button, a, select, input')) {
      event.preventDefault();
      startStrip(session);
    }
  });
  look.addEventListener('change', () => { if (session?.live) paintOverlay(session); });
  el('retry').addEventListener('click', startCamera);
  el('retake').addEventListener('click', startCamera);
  el('close').addEventListener('click', dismiss);
  dialog.addEventListener('cancel', event => { event.preventDefault(); dismiss(); });
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    dispose();
    if (opener?.isConnected && (!document.activeElement || document.activeElement === document.body ||
        dialog.contains(document.activeElement))) opener.focus({ preventScroll: true });
    opener = null;
  });
  window.addEventListener('pagehide', () => { if (dialog.open) dismiss(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && session?.stream) failed(session, 'The camera paused when you left the booth. Retry when you’re ready.');
  });
  window.ClownCamera = {
    open(style, trigger) {
      if (dialog.open || document.querySelector('dialog[open]')) return;
      opener = trigger || document.getElementById('camera-open') || document.activeElement;
      look.value = [...look.options].some(option => option.value === style) ? style : 'classic';
      opener?.focus({ preventScroll: true });
      dialog.showModal();
      startCamera();
    }
  };
})();
