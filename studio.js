(() => {
  'use strict';

  const el = id => document.getElementById(id);
  const photo = el('photo');
  const print = el('print');
  const fonts = getComputedStyle(document.documentElement);
  const printSerif = fonts.getPropertyValue('--serif').trim();
  const printSans = fonts.getPropertyValue('--sans').trim();
  const fitDialog = el('fitting');
  const guide = el('guide');
  const featureNames = ['leftEye', 'rightEye', 'nose', 'mouth'];
  const fitSteps = [
    ['Left eye', 'Tap the pupil on the left side of your photo.'],
    ['Right eye', 'Tap the pupil on the right side of your photo.'],
    ['Nose tip', 'Tap the very tip of the nose on your photo.'],
    ['Mouth center', 'Tap the middle of the lips. Then drag any point to fine-tune the makeup.'],
  ];
  const exampleCrop = { x: 175, y: 230, size: 540 };
  const styles = {
    classic: 'The Classic', pierrot: 'Pierrot', rodeo: 'Rodeo',
    harlequin: 'Harlequin', bubblegum: 'Bubblegum', sunburst: 'Sunburst'
  };
  const sampleFit = { leftEye: { x: 336, y: 425 }, rightEye: { x: 548, y: 422 }, nose: { x: 421, y: 554 }, mouth: { x: 444, y: 666 } };
  const sample = new Image();
  const sampleName = 'Sample portrait · Buster Keaton';
  let sampleLoading;

  function loadSample() {
    if (!sampleLoading) {
      sample.src = document.querySelector('meta[name="sample-portrait"]').content;
      sampleLoading = sample.decode().catch(error => {
        sampleLoading = null;
        throw error;
      });
    }
    return sampleLoading;
  }
  let current = null;
  let look = 'classic';
  let after = true;
  let loadId = 0;
  let paintFrame = 0;
  let selectedPoints = [];
  let cursor = null;
  let showCursor = false;
  let draftAnchors = null;
  let draftRotation = 0;
  let fitFrame = 0;
  let placementTrigger = null;
  const fitPhoto = el('fit-photo');
  const cardGrid = el('look-cards');
  const styleCards = [...cardGrid.querySelectorAll('[data-look]')];
  const picker = el('look-picker');

  // Store landmarks at zero rotation. Turning the makeup always starts from
  // these points, so a full turn restores them without accumulating drift.
  function turnPoint(point, pivot, degrees) {
    if (!degrees || point === pivot) return point;
    const radians = degrees * Math.PI / 180;
    const cos = Math.cos(radians), sin = Math.sin(radians);
    const dx = point.x - pivot.x, dy = point.y - pivot.y;
    return { x: pivot.x + dx * cos - dy * sin, y: pivot.y + dx * sin + dy * cos };
  }

  function turnAnchors(anchors, degrees) {
    if (!degrees) return anchors;
    return Object.fromEntries(featureNames.map(name =>
      [name, turnPoint(anchors[name], anchors.nose, degrees)]));
  }

  function renderPortrait(canvas, anchors) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(canvas.width / photo.width, canvas.height / photo.height);
    ctx.drawImage(current.source, 0, 0, photo.width, photo.height);
    if (anchors) window.ClownPaint.draw(ctx, anchors, look, el('amount').valueAsNumber / 100);
    ctx.restore();
  }

  function framePrint(label) {
    // Keep ordinary photos at their working resolution. A small raster gets
    // a larger print for legible type, and a very thin one gets wider paper.
    const scale = Math.max(1, 600 / Math.max(photo.width, photo.height));
    const imageWidth = Math.round(photo.width * scale);
    const imageHeight = Math.round(photo.height * scale);
    const paperWidth = Math.max(imageWidth, Math.round(imageHeight * 0.60));
    const edge = Math.round(paperWidth * 0.035);
    const width = paperWidth + 2 * edge;
    const photoBottom = edge + imageHeight;
    const height = photoBottom + Math.round(paperWidth * 0.18);
    if (print.width !== width) print.width = width;
    if (print.height !== height) print.height = height;

    const ctx = print.getContext('2d');
    ctx.fillStyle = '#fff9e9';
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = scale === 1 || Math.min(photo.width, photo.height) > 32;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, Math.floor((width - imageWidth) / 2), edge, imageWidth, imageHeight);

    const center = width / 2;
    const titleY = photoBottom + paperWidth * 0.061;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#292922';
    ctx.font = 'italic 600 ' + Math.round(paperWidth * 0.071) + 'px ' + printSerif;
    ctx.fillText(label, center, titleY);
    const textEdge = ctx.measureText(label).width / 2 + paperWidth * 0.035;
    const rule = paperWidth * 0.062;
    const weight = Math.max(1, Math.round(paperWidth * 0.003));
    ctx.fillStyle = '#8b8071';
    ctx.fillRect(center - textEdge - rule, titleY - weight / 2, rule, weight);
    ctx.fillRect(center + textEdge, titleY - weight / 2, rule, weight);
    ctx.fillStyle = '#554d43';
    ctx.font = '500 ' + Math.round(paperWidth * 0.040) + 'px ' + printSans;
    ctx.fillText(el('print-credit').textContent, center, photoBottom + paperWidth * 0.132);
  }

  function draw() {
    if (!current) return;
    renderPortrait(photo, after ? turnAnchors(current.anchors, current.rotation) : null);
    const label = after ? styles[look] : 'The Original';
    framePrint(label);
    print.hidden = false;
    el('sample-print').hidden = true;
    el('caption').textContent = label;
    print.setAttribute('aria-label', label + ', ' + current.name + '. ' + el('print-credit').textContent);
  }

  async function queueDraw() {
    if (!await portraitReady()) return;
    cancelAnimationFrame(paintFrame);
    paintFrame = requestAnimationFrame(draw);
  }

  function compare(withPaint) {
    after = withPaint;
    el('before').setAttribute('aria-pressed', String(!after));
    el('after').setAttribute('aria-pressed', String(after));
    queueDraw();
  }

  function setPortrait(source, anchors, name, isSample, detected = false) {
    current = { source, anchors, guideAnchors: anchors, rotation: 0, name, isSample, detected, manuallyPlaced: false };
    photo.width = source.naturalWidth || source.width;
    photo.height = source.naturalHeight || source.height;
  }

  // The first print is already painted in the HTML. Load its editable photo
  // only when somebody changes the sample, opens placement, or downloads it.
  async function portraitReady() {
    if (current) return true;
    const id = loadId;
    try {
      await loadSample();
      if (id !== loadId || (current && !current.isSample)) return false;
      if (!current) setPortrait(sample, sampleFit, sampleName, true);
      return true;
    } catch {
      if (id === loadId) el('notice').textContent = 'Couldn’t load the sample. Upload a portrait to start painting.';
      return false;
    }
  }

  function showPhoto(source, anchors, name, isSample, detected = false) {
    if (fitDialog.open) {
      placementTrigger = null;
      fitDialog.close();
    }
    setPortrait(source, anchors, name, isSample, detected);
    displayLook(false);
    el('look-intro').textContent = isSample ? 'Pick a look to open the placement guide.' :
      (detected ? 'Pick a look to check the suggested placement.' : 'Pick a look, then mark the eyes, nose, and mouth.');
    el('place').classList.remove('fit-suggested');
    el('filename').textContent = name;
    el('filename').title = name;
    el('restore').hidden = isSample;
    el('drop-hint').hidden = !isSample;
    el('placement-tip').textContent = isSample ? 'Move the points or rotate the makeup.' :
      (detected ? 'Eyes, nose, and mouth found. You can fine-tune each point.' :
        'The booth couldn’t locate all four features. Use the guide to mark them.');
    el('notice').textContent = '';
    el('save-notice').textContent = '';
    compare(true);
  }

  function setLoading(busy) {
    el('preview').setAttribute('aria-busy', String(busy));
    el('notice').toggleAttribute('data-loading', busy);
    for (const control of document.querySelectorAll('.workspace [data-editor-control]')) control.disabled = busy;
  }

  async function useSample() {
    const id = ++loadId;
    setLoading(true);
    el('notice').textContent = 'Opening the sample…';
    try {
      await loadSample();
      if (id !== loadId) return;
      showPhoto(sample, sampleFit, sampleName, true);
    } catch {
      if (id === loadId) el('notice').textContent = 'Upload a portrait to start painting.';
    } finally {
      if (id === loadId) setLoading(false);
    }
  }

  async function upload(file) {
    if (!file) return;
    const id = ++loadId;
    setLoading(true);
    el('notice').textContent = 'Opening your photo…';
    try {
      const source = await window.ClownPhoto.load(file);
      if (id !== loadId) return;
      el('notice').textContent = 'Finding eyes, nose, and mouth…';
      // Give the progress message a frame before cached detection starts CPU work.
      await new Promise(resolve => setTimeout(resolve, 20));
      if (id !== loadId) return;
      const { anchors, detected } = await window.ClownPhoto.fit(source);
      if (id !== loadId) return;
      showPhoto(source, anchors, file.name || 'Your portrait', false, detected === true);
    } catch (error) {
      if (id === loadId) el('notice').textContent = error.message || 'Couldn’t open that photo. Try a JPG, PNG, or WebP.';
    } finally {
      if (id === loadId) setLoading(false);
    }
  }

  el('file').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    upload(file);
  });
  el('upload-photo').addEventListener('click', () => el('file').click());
  el('restore').addEventListener('click', useSample);
  const dropBanner = document.querySelector('.drop-banner');
  let dragDepth = 0;
  const hasFiles = event => [...event.dataTransfer.types].includes('Files');
  document.addEventListener('dragover', event => {
    if (hasFiles(event)) event.preventDefault();
  });
  document.addEventListener('drop', event => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth = 0;
    dropBanner.hidden = true;
    if (!fitDialog.open && !guide.open) upload(event.dataTransfer.files[0]);
  });
  el('preview').addEventListener('dragenter', event => {
    if (!hasFiles(event)) return;
    dragDepth++;
    dropBanner.hidden = false;
  });
  el('preview').addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (!dragDepth) dropBanner.hidden = true;
  });

  el('before').addEventListener('click', () => compare(false));
  el('after').addEventListener('click', () => compare(true));
  function displayLook(compact) {
    picker.value = look;
    for (const card of styleCards) {
      const selected = card.dataset.look === look;
      card.setAttribute('aria-pressed', String(selected));
      if (selected && compact) {
        const thumb = el('look-thumbnail');
        thumb.className = look;
        thumb.replaceChildren(card.querySelector('img').cloneNode());
      }
    }
    cardGrid.hidden = compact;
    el('compact-look').hidden = !compact;
    el('look-legend').textContent = compact ? 'Makeup look' : 'Choose a look';
    el('look-intro').hidden = compact;
    el('choose-next').hidden = compact || current.isSample;
    el('file-types').hidden = !el('choose-next').hidden;
  }

  function suggestPlacement() {
    el('place').classList.add('fit-suggested');
    el('placement-tip').textContent = picker.selectedOptions[0].text + ' uses your current fit. Adjust placement to fine-tune it.';
  }

  for (const card of styleCards) {
    picker.add(new Option(card.querySelector('.look-name').textContent, card.dataset.look));
    card.addEventListener('click', async event => {
      const id = loadId;
      if (!await portraitReady() || id !== loadId || cardGrid.hidden || document.querySelector('dialog[open]')) return;
      look = card.dataset.look;
      displayLook(true);
      compare(true);
      if (current.manuallyPlaced) {
        picker.focus({ preventScroll: true });
        suggestPlacement();
      } else {
        openPlacement(event.detail === 0, true);
      }
    });
  }
  picker.addEventListener('change', () => {
    look = picker.value;
    displayLook(true);
    compare(true);
    suggestPlacement();
  });
  el('choose-next').addEventListener('click', event => {
    event.preventDefault();
    cardGrid.querySelector('[aria-pressed="true"]').focus();
  });
  function syncAmount() {
    const percent = el('amount').value + '%';
    el('amount-value').value = percent;
    el('amount').style.setProperty('--amount', percent);
  }
  syncAmount();
  el('amount').addEventListener('input', () => {
    syncAmount();
    compare(true);
  });

  function drawFitExample() {
    const canvas = el('fit-example-photo');
    const ctx = canvas.getContext('2d');
    if (!sample.complete || !sample.naturalWidth) return;
    const { x, y, size } = exampleCrop;
    ctx.drawImage(sample, x, y, size, size, 0, 0, canvas.width, canvas.height);
  }

  function updateFit() {
    const index = selectedPoints.length;
    const [title, hint] = fitSteps[index];
    const name = featureNames[index];
    el('fit-target-label').textContent = 'Your photo · tap ' + ['the left pupil', 'the right pupil', 'the nose tip', 'the mouth center'][index];
    el('fit-feature').textContent = title;
    const needsHelp = !index && !current.isSample && !current.detected && !current.manuallyPlaced;
    el('fit-prompt').textContent = needsHelp ? 'The booth couldn’t locate all four features. ' + hint : hint;
    el('fit-count').textContent = 'Step ' + (index + 1) + ' of ' + fitSteps.length;
    Array.from(el('fit-progress').children).forEach((bar, i) => {
      bar.classList.toggle('done', i < index);
      bar.classList.toggle('active', i === index);
    });
    const example = el('fit-example-art');
    example.dataset.feature = name;
    const target = sampleFit[name];
    example.style.setProperty('--target-x', 100 * (target.x - exampleCrop.x) / exampleCrop.size + '%');
    example.style.setProperty('--target-y', 100 * (target.y - exampleCrop.y) / exampleCrop.size + '%');
    el('fit-surface').setAttribute('aria-label', 'Place ' + title.toLowerCase() + ' on your photo');
    el('fit-back').disabled = index === 0;
    el('fit-use-current').hidden = index !== 0;
    if (!cursor) cursor = { ...current.guideAnchors[name] };
    drawFitMarks();
  }

  function drawFitMarks() {
    el('fit-marks').replaceChildren();
    const addMark = (point, isCursor) => {
      const dot = document.createElement('i');
      dot.className = isCursor ? 'fit-dot cursor' : 'fit-dot';
      dot.style.left = 100 * point.x / photo.width + '%';
      dot.style.top = 100 * point.y / photo.height + '%';
      el('fit-marks').append(dot);
    };
    selectedPoints.forEach(point => addMark(point, false));
    if (showCursor) {
      addMark(cursor, true);
      fitView.reveal(cursor.x / photo.width, cursor.y / photo.height);
    }
  }

  function mark(point) {
    if (selectedPoints.length === 1 && (point.x <= selectedPoints[0].x || Math.hypot(point.x - selectedPoints[0].x, point.y - selectedPoints[0].y) < 2)) {
      el('fit-prompt').textContent = 'Mark the other eye, to the right of your first point.';
      return;
    }
    selectedPoints.push(point);
    cursor = null;
    if (selectedPoints.length < featureNames.length) {
      updateFit();
      return;
    }
    startRefining(Object.fromEntries(featureNames.map((name, i) => [name, selectedPoints[i]])));
  }

  const handles = window.ClownDragPoints(el('fit-handles'), fitPhoto, (feature, point) => {
    if (!draftAnchors) return;
    if (feature === 'nose' && draftRotation) {
      // Rebase around the moved pivot, holding the other three marks still.
      const displayed = { ...turnAnchors(draftAnchors, draftRotation), nose: point };
      draftAnchors = turnAnchors(displayed, -draftRotation);
    } else {
      draftAnchors[feature] = turnPoint(point, draftAnchors.nose, -draftRotation);
    }
    if (document.activeElement.matches('.drag-point:focus-visible:not(.is-dragging)')) {
      fitView.reveal(point.x / photo.width, point.y / photo.height);
    }
    if (fitFrame) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      if (fitDialog.open && draftAnchors) renderPortrait(fitPhoto, turnAnchors(draftAnchors, draftRotation));
    });
  });

  const fitView = window.ClownFitZoom(el('fit-surface'), el('fit-content'), handles.cancelDrag);

  function setRefining(refining) {
    const surface = el('fit-surface');
    fitDialog.classList.toggle('refining', refining);
    fitDialog.querySelector('.fit-guide').hidden = refining;
    for (const id of ['fit-count', 'fit-progress', 'fit-keys', 'fit-back', 'fit-marks']) {
      el(id).hidden = refining;
    }
    for (const id of ['drag-instructions', 'fit-handles', 'fit-replace', 'fit-apply', 'fit-rotation']) {
      el(id).hidden = !refining;
    }
    el('fit-target-label').textContent = refining ? 'Live preview' : 'Your photo';
    surface.setAttribute('role', refining ? 'group' : 'button');
    surface.tabIndex = refining ? -1 : 0;
    surface.setAttribute('aria-describedby', refining ? 'drag-instructions' : 'fit-prompt fit-keys');
  }

  function setRotation(degrees) {
    if (!draftAnchors) return;
    draftRotation = degrees % 360;
    if (draftRotation > 180) draftRotation -= 360;
    if (draftRotation < -180) draftRotation += 360;
    const displayed = turnAnchors(draftAnchors, draftRotation);
    handles.show(displayed, photo.width, photo.height, draftRotation === 0);
    renderPortrait(fitPhoto, displayed);
    el('rotation-value').textContent = (draftRotation < 0 ? '−' + -draftRotation : draftRotation) + '°';
    el('rotate-reset').disabled = draftRotation === 0;
  }

  el('rotate-left').addEventListener('click', () => setRotation(draftRotation - 5));
  el('rotate-right').addEventListener('click', () => setRotation(draftRotation + 5));
  el('rotate-reset').addEventListener('click', () => setRotation(0));

  function startRefining(anchors, degrees = 0, suggested = false) {
    draftAnchors = { ...anchors };
    setRefining(true);
    el('fit-title').textContent = suggested ? 'Check suggested placement' : 'Fine-tune placement';
    el('fit-cancel').textContent = suggested ? 'Cancel edits' : 'Cancel';
    el('fit-surface').setAttribute('aria-label', 'Makeup placement points');
    setRotation(degrees);
    el('fit-title').focus({ preventScroll: true });
  }

  function startGuide(keyboard) {
    draftAnchors = null;
    draftRotation = 0;
    handles.hide();
    setRefining(false);
    el('fit-title').textContent = 'Adjust placement';
    renderPortrait(fitPhoto, null);
    const example = el('fit-example-art');
    loadSample().then(() => {
      example.hidden = false;
      drawFitExample();
    }, () => { example.hidden = true; });
    selectedPoints = [];
    cursor = null;
    showCursor = keyboard;
    updateFit();
    el('fit-surface').focus({ preventScroll: true });
  }

  function openPlacement(keyboard, fromFirstLook = false) {
    if (document.querySelector('dialog[open]')) return;
    placementTrigger = fromFirstLook ? picker : el('place');
    // Establish the return target even in browsers that don't focus clicked buttons.
    placementTrigger.focus({ preventScroll: true });
    el('place').classList.remove('fit-suggested');
    el('placement-tip').textContent = 'Move the points or rotate the makeup.';
    el('fit-cancel').textContent = fromFirstLook ? 'Skip for now' : 'Cancel';
    fitPhoto.width = photo.width;
    fitPhoto.height = photo.height;
    fitView.reset();
    el('fit-surface').style.setProperty('--fit-aspect', fitPhoto.width / fitPhoto.height);
    fitDialog.showModal();
    if (current.manuallyPlaced || current.detected) startRefining(current.anchors, current.rotation, !current.manuallyPlaced);
    else startGuide(keyboard);
  }
  el('place').addEventListener('click', async event => {
    const id = loadId;
    if (await portraitReady() && id === loadId) openPlacement(event.detail === 0);
  });
  const clamp = (value, max) => Math.max(0, Math.min(max, value));
  el('fit-surface').addEventListener('click', event => {
    if (draftAnchors) {
      if (event.target === fitPhoto) setRotation(draftRotation + 5);
      return;
    }
    const bounds = el('fit-photo').getBoundingClientRect();
    showCursor = false;
    mark({
      x: clamp((event.clientX - bounds.left) / bounds.width, 1) * photo.width,
      y: clamp((event.clientY - bounds.top) / bounds.height, 1) * photo.height
    });
  });
  el('fit-surface').addEventListener('keydown', event => {
    if (draftAnchors) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      showCursor = true;
      mark(cursor);
      return;
    }
    const moves = { ArrowUp: [0,-1], ArrowDown: [0,1], ArrowLeft: [-1,0], ArrowRight: [1,0] };
    if (!Object.hasOwn(moves, event.key)) return;
    event.preventDefault();
    const step = (event.shiftKey ? 0.025 : 0.004) * Math.min(photo.width, photo.height);
    const [dx, dy] = moves[event.key];
    cursor = { x: clamp(cursor.x + dx * step, photo.width), y: clamp(cursor.y + dy * step, photo.height) };
    showCursor = true;
    drawFitMarks();
  });
  el('fit-back').addEventListener('click', event => {
    cursor = selectedPoints.pop();
    showCursor = event.detail === 0;
    updateFit();
    el('fit-surface').focus({ preventScroll: true });
  });
  el('fit-use-current').addEventListener('click', () => startRefining(current.anchors, current.rotation, current.detected && !current.manuallyPlaced));
  el('fit-replace').addEventListener('click', event => startGuide(event.detail === 0));
  el('fit-apply').addEventListener('click', () => {
    if (!draftAnchors) return;
    current.anchors = draftAnchors;
    current.rotation = draftRotation;
    current.manuallyPlaced = true;
    if (!cardGrid.hidden) el('look-intro').textContent = 'Placement saved. Pick a look to use it.';
    el('placement-tip').textContent = 'Open again to move or rotate the makeup.';
    fitDialog.close();
    compare(true);
  });
  el('fit-cancel').addEventListener('click', () => fitDialog.close());
  fitDialog.addEventListener('close', () => {
    if (fitDialog.open) return;
    const active = document.activeElement;
    // The close event is queued. Respect focus that moved after the dialog closed.
    if (placementTrigger && (!active || active === document.body || fitDialog.contains(active)) &&
        !document.querySelector('dialog[open]')) {
      placementTrigger.focus({ preventScroll: true });
    }
    placementTrigger = null;
    cancelAnimationFrame(fitFrame);
    fitFrame = 0;
    draftAnchors = null;
    handles.hide();
    fitView.reset();
    fitPhoto.width = fitPhoto.height = 1;
  });
  el('help-open').addEventListener('click', () => guide.showModal());
  el('help-close').addEventListener('click', () => guide.close());

  el('save').addEventListener('click', async () => {
    if (!await portraitReady()) return;
    const base = current.isSample ? 'buster-keaton' : current.name.replace(/\.[^.]+$/, '');
    const filename = base + '-' + (after ? look : 'original') + '.png';
    const failed = () => { el('save-notice').textContent = 'Couldn’t save this portrait. Try opening a photo again.'; };
    draw();
    try {
      print.toBlob(blob => {
        if (!blob) return failed();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
      }, 'image/png');
    } catch { failed(); }
  });

  for (const control of document.querySelectorAll('[data-editor-control]')) control.disabled = false;
})();
