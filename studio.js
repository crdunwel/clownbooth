(() => {
  'use strict';

  const el = id => document.getElementById(id);
  const bodyArtEnabled = document.body.dataset.bodyArt === 'on';
  el('paint-layers').hidden = !bodyArtEnabled;
  const photo = el('photo');
  const print = el('print');
  const fonts = getComputedStyle(document.documentElement);
  const printSerif = fonts.getPropertyValue('--serif').trim();
  const printSans = fonts.getPropertyValue('--sans').trim();
  const fitDialog = el('fitting');
  const guide = el('guide');
  const previewActionsButton = el('preview-actions');
  const editorActions = window.ClownEditorActions(el('editor-actions'));
  const featureNames = ['leftEye', 'rightEye', 'nose', 'mouth'];
  const fitSteps = [
    ['Left eye', 'Tap the pupil on the left side of your photo.'],
    ['Right eye', 'Tap the pupil on the right side of your photo.'],
    ['Nose tip', 'Tap the very tip of the nose on your photo.'],
    ['Mouth center', 'Tap the middle of the lips. Then drag any point to fine-tune the makeup.'],
  ];
  const exampleCrop = { x: 175, y: 230, size: 540 };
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
  let activeFace = null;
  let moment = null;
  let newFace = null; // Committed only when the placement dialog is confirmed.
  let pendingStillRemoval = null;
  let printImageRect = null;
  const targets = el('face-targets');
  let look = 'classic';
  let after = true;
  let loadId = 0;
  let opening;
  let openingStarted;
  const previewProgress = window.ClownPreviewProgress;
  let paintFrame = 0;
  const gifPreview = el('gif-preview');
  const gifPlay = el('gif-play');
  const animationScripts = new Map();
  let gifJob = null;
  let movieJob = null;
  let gifPaused = false;
  let selectedPoints = [];
  let cursor = null;
  let showCursor = false;
  let draftAnchors = null;
  let draftRotation = 0;
  let draftBaseSizes = {};
  let replaceProfile = false;
  let draftAdjustments = {};
  let draftHiddenFeatures = {};
  let draftFeatureTransforms = {};
  let fitFrame = 0;
  let placementTrigger = null;
  let tapSearch = null;
  const fitPhoto = el('fit-photo');
  const cardGrid = el('look-cards');
  const styleCards = [...cardGrid.querySelectorAll('[data-look]')];
  const styles = Object.fromEntries(styleCards.map(card => [
    card.dataset.look, card.querySelector('.look-name').textContent
  ]));
  const sizeFeature = el('fit-size-feature');
  const sizeSlider = el('fit-size');
  const clipFacesButton = el('clip-faces-button');
  const wearerList = el('clip-wearer-list');
  const momentLook = el('moment-look');
  const momentIntensity = el('moment-intensity');
  const featureProperty = el('fit-property');
  const sliderRanges = {
    size: {min:50, max:175, step:5, unit:'%'},
    rotation: {min:-180, max:180, step:1, unit:'°'},
    skew: {min:-45, max:45, step:1, unit:'°'}
  };
  const viewTools = fitDialog.querySelector('.fit-view-tools');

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

  function bodyWearer() {
    return current.faces[current.bodyPose?.faceIndex ?? 0];
  }

  function facesInView() {
    return (current.group ? current.faces : [activeFace]).filter(face => !face.removed);
  }

  function subjectWearerId(index) {
    return 'subject:' + index;
  }

  function posterMakeup(face) {
    const id = face.wearerId || subjectWearerId(face.subjectIndex ?? current.faces.indexOf(face));
    const chosen = current.wearerStyles?.[id];
    return {look:chosen?.look ?? face.look, intensity:chosen?.intensity ?? face.intensity};
  }

  function changePosterMakeup(changes) {
    if (activeFace.removed) return;
    if (current.wearerStyles && Object.keys(current.wearerStyles).length) {
      const {look, intensity} = posterMakeup(activeFace);
      const id = subjectWearerId(current.faces.indexOf(activeFace));
      current.wearerStyles = {...current.wearerStyles, [id]:{look, intensity, ...changes}};
    } else {
      Object.assign(activeFace,changes);
    }
  }

  function renderPortrait(canvas, anchors, baseSizes = activeFace.baseSizes, adjustments = activeFace.adjustments, showBody = current.useBodyArt) {
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.save();
    ctx.scale(canvas.width / photo.width, canvas.height / photo.height);
    const scene = canvas === fitPhoto ? moment : null;
    const source = scene?.source || current.source;
    ctx.drawImage(source, 0, 0, photo.width, photo.height);
    if (showBody && current.bodyReference === source) {
      const wearer = bodyWearer();
      window.ClownBodyArt.draw(ctx, current.bodyPose, wearer.look, wearer.intensity / 100);
    }
    const pending = canvas === fitPhoto ? newFace : null;
    const hasPosterEdits = canvas === photo && current.useFacePaint && current.momentEdits?.length;
    let editedPoster;
    if (canvas === photo) current.posterSubjects = null;
    if (hasPosterEdits) {
      const index = current.animation.fitFrameIndex || 0;
      const subject = current.faces.indexOf(activeFace);
      const inView = entry => current.modeOverride !== false || entry.subjectIndex === subject;
      const faces = facesInView().map(face => ({...face,subjectIndex:current.faces.indexOf(face)}));
      const pins = current.momentEdits.filter(edit => edit.frameIndex === index && inView(edit));
      // Only reuse a completed render for this edit list and this solo/group selection.
      const cached = current.posterFit;
      const placements = cached?.edits === current.momentEdits && cached.mode === current.modeOverride &&
        (current.modeOverride !== false || cached.subject === subject) ? cached.placements : [];
      const visible = applyMomentPlacements(faces,placements,pins);
      current.posterSubjects = new Set(visible.map(face => face.subjectIndex));
      if (after) editedPoster = visible;
    }
    if (anchors || pending || scene || editedPoster) {
      // Keep the already-painted people visible while the new face is being marked.
      const subject = pending || scene?.face || activeFace;
      const faces = scene ? scene.faces.filter(face => face.detected || face.manuallyPlaced) :
        editedPoster || (pending && !hasFaceFit() ? [] : [...facesInView()]);
      if (pending && anchors) faces.push(pending);
      for (let i = faces.length - 1; i >= 0; i--) {
        const face = faces[i];
        if (canvas === fitPhoto && face === pendingStillRemoval) continue;
        const selected = Boolean(anchors) && face === subject;
        const base = selected ? baseSizes : face.baseSizes;
        const edits = selected ? adjustments : face.adjustments;
        const newPlacement = canvas === fitPhoto && selected && replaceProfile;
        const sizes = newPlacement ? {} : featureVisibility(face);
        sizes.sequence = Boolean(current.animation);
        sizes.hiddenFeatures = canvas === fitPhoto && selected ? draftHiddenFeatures : face.hiddenFeatures;
        sizes.featureTransforms = canvas === fitPhoto && selected ? draftFeatureTransforms : face.featureTransforms;
        for (const feature of [...featureNames, 'cheeks']) {
          sizes[feature] = (base[feature] ?? 1) * (edits[feature] ?? 1) * (edits.all ?? 1);
        }
        const points = selected ? anchors : turnAnchors(face.anchors, face.rotation);
        if (!newPlacement && face.geometry?.inkLips) sizes.mouth = (edits.mouth ?? 1) * (edits.all ?? 1);
        const geometry = newPlacement ? window.ClownMesh.referenceFace() : face.geometry;
        const makeup = scene ? face : posterMakeup(face);
        window.ClownPaint.draw(ctx, points, makeup.look, makeup.intensity / 100, sizes, geometry, source);
      }
    }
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
    printImageRect = { x: Math.floor((width - imageWidth) / 2), y: edge, width: imageWidth, height: imageHeight };
    ctx.drawImage(photo, printImageRect.x, edge, imageWidth, imageHeight);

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

  function loadAnimationScript(file) {
    if (!animationScripts.has(file)) {
      const ready = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = window.ClownAssets.url('assets/effects/' + file);
        script.onload = () => { script.remove(); resolve(); };
        script.onerror = () => {
          script.remove();
          animationScripts.delete(file);
          reject(new Error('Couldn’t open the animation editor. Try again.'));
        };
        document.head.append(script);
      });
      animationScripts.set(file, ready);
    }
    return animationScripts.get(file);
  }

  async function openAnimation(file, signal) {
    const signature = await file.slice(0, 6).text();
    const isGif = signature === 'GIF89a' || signature === 'GIF87a' ||
      file.type === 'image/gif' || (!file.type && /\.gif$/i.test(file.name));
    const isVideo = /^video\//i.test(file.type) || /\.(mp4|m4v|mov|webm)$/i.test(file.name);
    if (!isGif && !isVideo) return null;
    signal.throwIfAborted();
    await Promise.all([
      loadAnimationScript(isGif ? 'gif-source.js' : 'video-source.js'),
      loadAnimationScript('gif-render.js'),
    ]);
    signal.throwIfAborted();
    return isGif ? window.ClownGifSource.readGifSource(file, signal) : window.ClownVideoSource.readVideoSource(file, signal);
  }

  function clearGifJob() {
    if (gifJob) {
      clearTimeout(gifJob.timer);
      gifJob.controller.abort();
      gifPreview.removeAttribute('src');
      if (gifJob.url) URL.revokeObjectURL(gifJob.url);
      gifJob = null;
    }
    gifPreview.hidden = gifPlay.hidden = true;
    print.removeAttribute('aria-hidden');
  }

  function suspendPreview() {
    if (!gifJob?.blob) clearGifJob();
    // The upload may already be ready while its first preview is waiting
    // for a paint frame. Editing or exporting ends that continuous wait.
    if (current.animation.previewStarted !== undefined) {
      delete current.animation.previewStarted;
      previewProgress.finish(opening.signal);
    }
  }

  function updateGifControls() {
    const exportsGif = Boolean(current?.animation);
    const isVideo = current?.animation?.kind === 'video';
    const ready = Boolean(gifJob?.blob);
    const busy = el('preview').getAttribute('aria-busy') === 'true';
    const canPlay = ready && current.animation.frameCount > 1;
    const playing = canPlay && !gifPaused && !fitDialog.open;
    const preparing = isVideo && !ready && !gifJob?.failed;
    gifPlay.hidden = !canPlay && !preparing && !(isVideo && gifJob?.failed);
    gifPlay.disabled = busy || preparing;
    gifPlay.textContent = preparing ? 'Preparing preview…' : gifJob?.failed ? 'Retry preview' : playing ? 'Pause GIF' : 'Play GIF';
    gifPreview.hidden = !playing;
    if (playing) {
      if (!gifPreview.hasAttribute('src')) gifPreview.src = gifJob.url;
      print.setAttribute('aria-hidden', 'true');
    } else {
      gifPreview.removeAttribute('src');
      print.removeAttribute('aria-hidden');
    }
    const save = el('save');
    save.disabled = busy || (exportsGif && !isVideo && !ready && !gifJob?.failed);
    el('save-label').textContent = isVideo ? (window.ClownSave.mobile ? 'Save video' : 'Download video') :
      exportsGif && gifJob?.failed ? 'Retry GIF' :
      exportsGif && !ready ? (gifJob?.percent ? 'Preparing GIF · ' + gifJob.percent + '%' : 'Preparing GIF…') :
      (window.ClownSave.mobile ? 'Save ' : 'Download ') + (exportsGif ? 'GIF' : 'image');
    if (isVideo || !exportsGif || window.ClownSave.mobile) {
      save.setAttribute('aria-haspopup', 'dialog');
      save.setAttribute('aria-controls', exportsGif && !isVideo ? 'save-media-dialog' : 'download-options');
    } else {
      save.removeAttribute('aria-haspopup');
      save.removeAttribute('aria-controls');
    }
    if (exportsGif && current.group) updateGroupHint(playing);
    if (isVideo) {
      el('export-gif').disabled = !ready || Boolean(movieJob);
      el('export-gif-detail').textContent = ready ? 'Silent loop' :
        gifJob?.failed ? 'Preview unavailable' : 'Preparing ' + (gifJob?.percent || 0) + '%';
    }
  }

  gifPlay.addEventListener('click', () => {
    if (gifJob?.failed) return compare(after);
    gifPaused = !gifPaused;
    if (!gifPaused && gifJob?.blob) {
      // A fresh URL restarts even a GIF that has already finished its finite loops.
      URL.revokeObjectURL(gifJob.url);
      gifJob.url = URL.createObjectURL(gifJob.blob);
    }
    updateGifControls();
  });

  function renderOptions(signal, timeline = current.animation) {
    let body = null;
    if (after && current.useBodyArt) {
      const wearer = bodyWearer();
      const subject = current.faces[current.bodyPose.faceIndex];
      body = {pose:current.bodyPose, reference:current.bodyReference,
        frameIndex:timeline.fromPreviewFrame?.(current.bodyFrameIndex) ?? current.bodyFrameIndex,
        subject, subjects:subject ? current.faces : undefined,
        look:wearer.look, intensity:wearer.intensity / 100};
    }
    const useFaces = after && current.useFacePaint;
    return {frame:snapshot(print), photoRect:{...printImageRect}, faces:useFaces ? [...facesInView()] : [],
      subjects:useFaces ? [...current.faces] : body?.subjects,
      wearerStyles:useFaces ? current.wearerStyles : undefined, wearerSource:current.animation,
      momentEdits:!useFaces ? [] : (current.momentEdits || [])
        .filter(edit => current.modeOverride !== false || edit.subjectIndex === current.faces.indexOf(activeFace))
        .map(edit => ({...edit, frameIndex:timeline.fromPreviewFrame?.(edit.frameIndex) ?? edit.frameIndex})),
      discoverFaces:useFaces && current.modeOverride !== false,
      newFaceLook:{look:current.faces[0].look, intensity:current.faces[0].intensity}, body, signal};
  }

  function prepareGif() {
    if (!current.animation || gifJob || movieJob || fitDialog.open || el('preview').getAttribute('aria-busy') === 'true') return;
    const job = { controller: new AbortController() };
    gifJob = job;
    const label = current.animation.kind === 'video' ? 'Preparing video preview' : 'Preparing your GIF';
    const progress = previewProgress.render(job.controller.signal, label, percent => {
      if (gifJob === job && job.percent !== percent) {
        job.percent = percent;
        updateGifControls();
      }
    }, current.animation.previewStarted);
    delete current.animation.previewStarted;
    // Sliders update the poster immediately. Encode when the user settles on a look.
    job.timer = setTimeout(async () => {
      try {
        const blob = await window.ClownGifRender.encode(current.animation, {
          ...renderOptions(job.controller.signal),
          onFaceCount(count) {
            if (gifJob !== job || count <= current.animationMaxFaces) return;
            current.animationMaxFaces = count;
            if (count > 1 && current.modeOverride == null && !current.group) {
              current.group = true;
              refreshGroupControls();
            }
          },
          ...progress,
        });
        if (gifJob !== job) return;
        job.blob = blob;
        job.url = URL.createObjectURL(blob);
        gifPreview.alt = print.getAttribute('aria-label');
        if (after && current.momentEdits?.length) {
          current.posterFit = {edits:current.momentEdits, mode:current.modeOverride,
            subject:current.faces.indexOf(activeFace),
            placements:window.ClownGifRender.placementsAt(current.animation,current.animation.fitFrameIndex || 0) || []};
          queueDraw();
        }
      } catch (error) {
        if (gifJob !== job) return;
        job.failed = true;
        el('save-notice').textContent = error.message || 'Couldn’t prepare that GIF. Please try again.';
      } finally {
        previewProgress.finish(job.controller.signal);
      }
      updateGifControls();
    }, 200);
  }

  function hasFaceFit() {
    return !activeFace.removed && (current.isSample || activeFace.detected || activeFace.manuallyPlaced);
  }

  function originalPrint() {
    return !after || (!current.useBodyArt && !(current.useFacePaint && (hasFaceFit() || current.animation)));
  }

  function draw() {
    if (!current) return;
    const showFace = after && current.useFacePaint && hasFaceFit();
    renderPortrait(photo, showFace ? turnAnchors(activeFace.anchors, activeFace.rotation) : null,
      activeFace.baseSizes, activeFace.adjustments, after && current.useBodyArt);
    const label = originalPrint() ? 'The Original' : current.useFacePaint && current.group && facesInView().length > 1 ? 'The Whole Circus' :
      styles[current.useBodyArt ? bodyWearer().look : look];
    framePrint(label);
    print.hidden = false;
    el('sample-print').hidden = true;
    updateFaceTargets();
    if (current.group && current.animation) updateGroupHint(!gifPreview.hidden);
    el('caption').textContent = label;
    print.setAttribute('aria-label', label + ', ' + current.name + '. ' + el('print-credit').textContent);
    prepareGif();
  }

  async function queueDraw() {
    if (!await portraitReady()) return;
    cancelAnimationFrame(paintFrame);
    paintFrame = requestAnimationFrame(draw);
  }

  function compare(withPaint) {
    if (current?.animation) {
      clearGifJob();
      updateGifControls();
      el('save-notice').textContent = '';
    }
    after = withPaint;
    el('before').setAttribute('aria-pressed', String(!after));
    el('after').setAttribute('aria-pressed', String(after));
    queueDraw();
  }

  function featureVisibility(face) {
    return {inkEyes:face.inkEyes, inkLips:face.inkLips, profile:face.profile, profileSpan:face.profileSpan, profileCheek:face.profileCheek, croppedEyeReach:face.croppedEyeReach,
      leftEyeOpacity:face.leftEyeOpacity, rightEyeOpacity:face.rightEyeOpacity,
      noseOpacity:face.noseOpacity, mouthOpacity:face.mouthOpacity};
  }

  function createFace(result, index, detected, baseSizes) {
    const looks = Object.keys(styles);
    const main = moment && current.faces[0];
    const firstLook = looks.indexOf(main?.look ?? look);
    const visibility=featureVisibility(result);
    const hiddenFeatures={...result.occlusion?.hidden};
    let geometry=result;
    if (!(result.mesh || result.profile || result.inkLips || result.inkEyes)) {
      geometry=window.ClownMesh.referenceFace();
      if (result.occlusion) geometry={...geometry,occlusion:result.occlusion};
    }
    // Low-confidence paint starts hidden but remains editable in Tools.
    // Retain the measured eye opacities for profile orientation.
    if (result.featureConfidence) for (const key of result.profile ? ['nose','mouth'] : featureNames) {
      if (visibility[key+'Opacity']!==0) continue;
      hiddenFeatures[key]=true;
      visibility[key+'Opacity']=1;
    }
    return {
      anchors:result.anchors, guideAnchors:result.anchors, rotation:0, adjustments:{},
      geometry,
      look:looks[(firstLook + index) % looks.length], intensity:main?.intensity ?? el('amount').valueAsNumber,
      ...visibility, hiddenFeatures,
      baseSizes, detected, manuallyPlaced:false
    };
  }

  function setPortrait(source, anchors, name, isSample, detected = false, baseSizes = {}, detectedFaces = [], animation = null, bodyPose = null) {
    const faces = (detectedFaces.length ? detectedFaces : [{anchors}]).map((result, i) =>
      createFace(result, i, detected, i === 0 ? baseSizes : window.ClownPhoto.measureSizes(source, result.anchors)));
    newFace = null;
    pendingStillRemoval = null;
    clearGifJob();
    const bodyOnly = bodyArtEnabled && Boolean(bodyPose && !detected);
    current = {source, name, isSample, detected, pickedLook:false, faces, group:faces.length > 1, animation,
      modeOverride:null, animationMaxFaces:detected ? faces.length : 0,
      bodyPose, bodyReference:source, bodyFrameIndex:animation?.fitFrameIndex || 0,
      useFacePaint:!bodyOnly, useBodyArt:bodyOnly};
    activeFace = faces[0];
    syncLayers();
    gifPaused = matchMedia('(prefers-reduced-motion: reduce)').matches;
    updateGifControls();
    photo.width = source.naturalWidth || source.width;
    photo.height = source.naturalHeight || source.height;
    refreshGroupControls();
  }

  function selectRegisteredFace(face) {
    activeFace = face;
    const makeup = posterMakeup(face);
    look = makeup.look;
    el('amount').value = makeup.intensity;
    syncAmount();
    displayLook();
  }

  function refreshGroupControls() {
    clipFacesButton.hidden = !(current.animation?.frameCount > 1);
    el('group-hint').hidden = !current.group;
    targets.replaceChildren();
    targets.hidden = !current.group || !hasFaceFit();
    if (current.group) updateGroupHint(!gifPreview.hidden);
    if (targets.hidden) return;
    current.faces.forEach((face, i) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'face-target';
      button.dataset.face = i;
      button.setAttribute('aria-keyshortcuts','Shift+F10');
      const number = document.createElement('span');
      number.textContent = i + 1;
      button.append(number);
      button.addEventListener('click', () => {
        if (el('preview').getAttribute('aria-busy') === 'true') return;
        selectRegisteredFace(face);
        compare(true);
      });
      targets.append(button);
    });
    updateFaceTargets();
  }

  function stopGroupSearch() {
    if (!current?.groupSearch) return;
    current.groupSearch.abort();
    current.groupSearch = null;
    if (current.group) updateGroupHint(!gifPreview.hidden);
  }

  async function findGroupFaces(portrait) {
    const job = new AbortController();
    portrait.groupSearch = job;
    updateGroupHint(false);
    try {
      const results = await window.ClownMesh.detect(portrait.source, 'GROUP', undefined, job.signal,
        portrait.animation ? undefined : window.ClownMesh.stillFaceLimit);
      if (job.signal.aborted || current !== portrait) return;
      portrait.groupScanned = true;
      let changed = false;
      for (const result of window.ClownPhoto.profileFacesFromMesh(results, portrait.source.width, portrait.source.height)) {
        // Remember dismissed detections when group mode runs a second pass.
        if (portrait.faces.some(face => (face.removed || face.detected || face.manuallyPlaced) &&
          (window.ClownMesh.sameFace({anchors:face.guideAnchors}, result) || window.ClownMesh.sameFace(face, result)))) continue;
        changed = true;
        const size = window.ClownPhoto.measureSizes(portrait.source, result.anchors);
        if (!hasFaceFit() && !activeFace.removed) {
          // Replace the unpainted estimate, keeping the user's chosen style.
          Object.assign(activeFace, {anchors:result.anchors, guideAnchors:result.anchors,
            geometry:result, ...featureVisibility(result), baseSizes:size, detected:true});
          portrait.detected = true;
          if (portrait.animation) portrait.animation.fitDetected = true;
        } else {
          const face = createFace(result, portrait.faces.length, true, size);
          portrait.faces.push(face);
          if (activeFace.removed) selectRegisteredFace(face);
        }
      }
      if (changed) {
        syncLayers();
        refreshGroupControls();
        compare(after);
      }
    } catch {
      // Manual placement remains available when the model cannot run.
    } finally {
      if (portrait.groupSearch === job) {
        portrait.groupSearch = null;
        updateGroupHint(!gifPreview.hidden);
      }
    }
  }

  function toggleGroupMode() {
    if (!current || current.isSample) return;
    stopGroupSearch();
    current.group = !current.group;
    current.modeOverride = current.group;
    const next = current.group && activeFace.removed && current.faces.find(face => !face.removed);
    if (next) selectRegisteredFace(next);
    refreshGroupControls();
    compare(after);
    if (current.group && facesInView().length <= 1 && !current.groupScanned) findGroupFaces(current);
  }

  function updateFaceTargets() {
    if (current?.animation) {
      // Small and long clips can export at a lower resolution than their poster.
      gifPreview.style.width = print.clientWidth + 'px';
      gifPreview.style.height = print.clientHeight + 'px';
    }
    if (targets.hidden || !printImageRect) return;
    targets.style.width = print.clientWidth + 'px';
    targets.style.height = print.clientHeight + 'px';
    const r = printImageRect;
    let number = 0;
    current.faces.forEach((face, i) => {
      const button = targets.children[i];
      button.hidden = !!face.removed || (current.posterSubjects != null && !current.posterSubjects.has(i));
      if (button.hidden) return;
      button.firstChild.textContent = ++number;
      const a = face.anchors;
      const span = Math.max(8, Math.hypot(a.rightEye.x - a.leftEye.x, a.rightEye.y - a.leftEye.y));
      const x = (a.leftEye.x + a.rightEye.x + a.nose.x) / 3;
      const y = (a.mouth.y + (a.leftEye.y + a.rightEye.y) / 2) / 2;
      button.style.left = 100 * (r.x + x / photo.width * r.width) / print.width + '%';
      button.style.top = 100 * (r.y + y / photo.height * r.height) / print.height + '%';
      button.style.width = 100 * span * 1.9 * r.width / (photo.width * print.width) + '%';
      button.style.height = 100 * span * 2.1 * r.height / (photo.height * print.height) + '%';
      button.setAttribute('aria-label', 'Edit face ' + number + ', ' + styles[posterMakeup(face).look]);
      button.setAttribute('aria-pressed', String(face === activeFace));
    });
  }
  new ResizeObserver(updateFaceTargets).observe(print);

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

  function showPhoto(source, anchors, name, isSample, detected = false, baseSizes = {}, faces = [], animation = null, bodyPose = null) {
    if (fitDialog.open) {
      closeMomentEditor();
      placementTrigger = null;
      fitDialog.close();
    }
    setPortrait(source, anchors, name, isSample, detected, baseSizes, faces, animation, bodyPose);
    displayLook();
    el('place').classList.remove('fit-suggested');
    el('filename').textContent = name;
    el('filename').title = name;
    const mediaName = animation?.kind === 'video' ? 'Video' : animation ? 'GIF' : 'Photo';
    el('choose-next').textContent = mediaName + ' ready · Choose a look';
    el('drop-hint').hidden = !isSample;
    el('placement-tip').textContent = isSample || detected ? '' : 'Place four points to fit the makeup.';
    el('notice').textContent = '';
    el('save-notice').textContent = '';
    compare(true);
  }

  function setLoading(busy) {
    if (busy) editorActions.close();
    el('preview').setAttribute('aria-busy', String(busy));
    el('notice').toggleAttribute('data-loading', busy);
    for (const control of document.querySelectorAll('.workspace [data-editor-control]')) control.disabled = busy;
    updateGifControls();
  }

  function beginOpening(message) {
    stopTapSearch();
    stopGroupSearch();
    ++loadId;
    if (downloads.open) downloads.close();
    movieJob?.abort();
    if (current?.animation) suspendPreview();
    opening?.abort();
    opening = new AbortController();
    openingStarted = performance.now();
    previewProgress.start(opening.signal, message, openingStarted);
    setLoading(true);
    el('notice').textContent = message;
    return opening.signal;
  }

  function finishOpening(signal) {
    if (signal.aborted) return;
    setLoading(false);
    // Keep the card in place when decoding hands off directly to frame rendering.
    if (current?.animation?.previewStarted === undefined || fitDialog.open) previewProgress.finish(signal);
    if (current?.animation && !gifJob) queueDraw();
  }

  async function useSample() {
    const signal = beginOpening('Opening the sample…');
    try {
      await loadSample();
      if (signal.aborted) return;
      showPhoto(sample, sampleFit, sampleName, true);
    } catch {
      if (!signal.aborted) el('notice').textContent = 'Upload a portrait to start painting.';
    } finally {
      finishOpening(signal);
    }
  }

  async function findBodyOnlyFit(source, animation, fit, signal) {
    if (!bodyArtEnabled || fit.faces?.length) return;
    el('notice').textContent = 'Checking for a body pose…';
    let timer;
    try {
      // Keep manual placement available on connections where the model stalls.
      const initial = loadAnimationScript('body-art.js').then(() => {
        signal.throwIfAborted();
        return window.ClownBodyArt.detect(fit.poster || source);
      });
      const pose = await Promise.race([initial, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Body placement timed out.')), 10000);
      })]);
      signal.throwIfAborted();
      if (fit.detected) {
        // The four-point fallback can mistake the back of a head for a face.
        // Only override it when the verified rear-facing head is the same subject.
        if (pose?.head && Math.hypot(fit.anchors.nose.x - pose.head.x, fit.anchors.nose.y - pose.head.y) < pose.span * 0.5) {
          fit.bodyPose = pose;
          fit.detected = false;
        }
        return;
      }
      fit.bodyPose = pose;
      if (pose || animation?.kind !== 'video') return;
      // An opening title or empty frame can precede a person in the shot.
      const last = animation.frameCount - 1;
      const probes = [...new Set([Math.round(last / 4), Math.round(last / 2), last])].filter(i => i > 0);
      for await (const {canvas, index} of animation.frames(signal, probes)) {
        const pose = await window.ClownBodyArt.detect(canvas);
        signal.throwIfAborted();
        if (pose) {
          fit.bodyPose = pose;
          fit.poster = snapshot(canvas);
          fit.fitFrameIndex = index;
          return;
        }
      }
    } catch {
      // Manual placement is still available when the optional model cannot load.
      signal.throwIfAborted();
    } finally {
      clearTimeout(timer);
    }
  }

  // Face paint is ready while the optional pose model loads. A new upload or a
  // manual refit can replace this portrait before the pose finishes.
  async function offerBodyArt(portrait) {
    if (!bodyArtEnabled) return;
    const id = loadId;
    const signal = opening?.signal;
    const {source, animation, faces} = portrait;
    const anatomicalFit = face => portrait.detected ? face.guideAnchors : face.anchors;
    const anchors = faces.map(anatomicalFit);
    const isCurrent = () => current === portrait && id === loadId && !signal?.aborted &&
      faces.every((face, i) => anatomicalFit(face) === anchors[i]);
    function offer(pose, reference, index) {
      if (!pose || !isCurrent()) return;
      portrait.bodyPose = pose;
      portrait.bodyReference = reference;
      portrait.bodyFrameIndex = index;
      syncLayers();
    }
    try {
      await loadAnimationScript('body-art.js');
      if (!isCurrent()) return;
      const pose = await window.ClownBodyArt.detect(source, {faces:anchors});
      const referenceIndex = animation?.fitFrameIndex || 0;
      if (!isCurrent()) return;
      if (pose) return offer(pose, source, referenceIndex);
      if (!animation || faces.length !== 1 || animation.frameCount < 2) return;
      // Videos support seeking. GIFs composite in order, so bound background
      // decoding while checking whether a close-up opens out to show a torso.
      const last = animation.kind === 'video' ? animation.frameCount - 1 : Math.min(animation.frameCount - 1, 96);
      const probes = [...new Set([Math.round(last / 4), Math.round(last / 2), last])].filter(i => i !== referenceIndex);
      for await (const {canvas, index} of animation.frames(signal, probes)) {
        if (!isCurrent() || index > last) return;
        if (!probes.includes(index)) continue;
        const visible = await window.ClownMesh.detect(canvas, 'FRAME');
        if (visible.length !== 1) continue;
        const pose = await window.ClownBodyArt.detect(canvas, {faces:[visible[0].anchors]});
        if (pose && isCurrent()) return offer(pose, snapshot(canvas), index);
      }
    } catch {
      // Face painting and the four placement points work without a pose model.
    }
  }

  async function upload(file) {
    if (!file) return;
    const signal = beginOpening('Opening your file…');
    try {
      let animation = await openAnimation(file, signal);
      signal.throwIfAborted();
      const source = animation ? animation.poster : await window.ClownPhoto.load(file);
      if (animation?.frameCount === 1 && animation.kind !== 'video') animation = null;
      signal.throwIfAborted();
      el('notice').textContent = animation ? 'Finding faces across the clip…' : 'Finding eyes, nose, and mouth…';
      previewProgress.phase(signal, animation ? 'Finding faces in the clip' : 'Finding faces');
      // Give the progress message a frame before cached detection starts CPU work.
      await new Promise(resolve => setTimeout(resolve, 20));
      signal.throwIfAborted();
      const fit = animation
        ? await window.ClownPhoto.fitAnimation(animation, signal)
        : await window.ClownPhoto.fit(source, false, signal);
      signal.throwIfAborted();
      await findBodyOnlyFit(source, animation, fit, signal);
      signal.throwIfAborted();
      if (animation) {
        animation.previewStarted = openingStarted;
        animation.fitPoster = fit.poster || source;
        animation.fitFrameIndex = fit.fitFrameIndex;
        animation.fitDetected = fit.detected === true;
      }
      showPhoto(fit.poster || source, fit.anchors, file.name || 'Untitled', false,
        fit.detected === true, fit.sizes, fit.faces, animation, fit.bodyPose);
      if (fit.detected && !fit.bodyPose) offerBodyArt(current);
    } catch (error) {
      if (!signal.aborted) el('notice').textContent = error.message || 'Couldn’t open that file. Try another photo, GIF, or short video.';
    } finally {
      finishOpening(signal);
    }
  }

  el('file').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    upload(file);
  });
  el('live-camera').addEventListener('click', event => window.ClownCamera.open(look, event.currentTarget));
  el('upload-photo').addEventListener('click', () => el('file').click());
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
    if (!document.querySelector('dialog[open]')) upload(event.dataTransfer.files[0]);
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
  function updateGroupHint(playing) {
    let hint;
    const faces = facesInView().filter(face => !current.posterSubjects || current.posterSubjects.has(current.faces.indexOf(face)));
    if (current.groupSearch) hint = 'Looking for smaller faces…';
    else if (!hasFaceFit() && !current.animation) hint = 'Use More preview actions to add a face.';
    else if (!playing && faces.length > 1 && faces.includes(activeFace)) {
      hint = 'Editing face ' + (faces.indexOf(activeFace) + 1) + ' of ' + faces.length;
    } else hint = '';
    if (el('group-hint').textContent !== hint) el('group-hint').textContent = hint;
  }
  function syncLayers() {
    el('face-paint').checked = current.useFacePaint;
    el('body-art').checked = current.useBodyArt;
    el('body-art-control').hidden = !current.bodyPose;
    const person = el('body-person');
    person.hidden = current.faces.length < 2 || current.bodyPose?.faceIndex === undefined;
    person.textContent = person.hidden ? '' : '· Face ' + (current.bodyPose.faceIndex + 1);
    el('placement-section').hidden = !current.useFacePaint;
    if (!current.pickedLook) {
      const hint = !current.useFacePaint ? (current.useBodyArt ? 'Pick a look for your body art.' : 'Select a paint layer to try a look.') :
        hasFaceFit() ? 'Pick a look to check the fit.' : 'Pick a look, then mark the eyes, nose, and mouth.';
      el('look-intro').textContent = hint;
    }
  }

  function displayLook() {
    if (current.group) updateGroupHint(!gifPreview.hidden);
    for (const card of styleCards) card.setAttribute('aria-pressed', String(card.dataset.look === look));
    el('look-intro').hidden = current.pickedLook;
    el('choose-next').hidden = current.pickedLook || current.isSample;
    el('file-types').hidden = !el('choose-next').hidden;
  }

  el('face-paint').addEventListener('change', async event => {
    if (!bodyArtEnabled) return;
    const enabled = event.currentTarget.checked;
    const id = loadId;
    if (!await portraitReady() || id !== loadId) return;
    current.useFacePaint = enabled;
    syncLayers();
    compare(true);
    const toggle = el('face-paint');
    if (enabled && !hasFaceFit()) openPlacement(toggle.matches(':focus-visible'), toggle);
  });

  el('body-art').addEventListener('change', event => {
    if (!bodyArtEnabled || !current?.bodyPose) return;
    current.useBodyArt = event.currentTarget.checked;
    syncLayers();
    compare(true);
  });

  for (const card of styleCards) {
    card.addEventListener('click', async event => {
      const id = loadId;
      if (!await portraitReady() || id !== loadId || document.querySelector('dialog[open]')) return;
      const firstPick = !current.pickedLook;
      current.pickedLook = true;
      look = card.dataset.look;
      changePosterMakeup({look});
      displayLook();
      compare(true);
      if (!current.useFacePaint) return;
      if (firstPick) openPlacement(event.detail === 0, card);
      else {
        el('place').classList.add('fit-suggested');
        el('placement-tip').textContent = activeFace.removed ? 'Add a face from More preview actions.' : '';
      }
    });
  }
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
    if (activeFace) changePosterMakeup({intensity:el('amount').valueAsNumber});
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
    const needsHelp = !index && !hasFaceFit() && !newFace;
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
    el('fit-use-current').hidden = index !== 0 || !!newFace;
    if (!cursor) cursor = { ...(newFace || moment?.face || activeFace).guideAnchors[name] };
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
    for (const point of selectedPoints) if (point) addMark(point, false);
    if (showCursor) {
      addMark(cursor, true);
      fitView.reveal(cursor.x / photo.width, cursor.y / photo.height);
    }
  }

  function completeGuide(guide, marks) {
    // Fit the guide's angle and scale to the visible marks so an absent point
    // can still support the other paint and can be restored later.
    const result = {...guide};
    const placed = featureNames.filter((name, i) => marks[i]);
    if (!placed.length) return result;
    featureNames.forEach((name, i) => { if (marks[i]) result[name] = marks[i]; });
    if (placed.length === featureNames.length) return result;
    const center = points => ({
      x:placed.reduce((sum, name) => sum + points[name].x, 0) / placed.length,
      y:placed.reduce((sum, name) => sum + points[name].y, 0) / placed.length
    });
    const a = center(guide), b = center(result);
    let dot = 0, cross = 0, length = 0;
    for (const name of placed) {
      const x = guide[name].x - a.x, y = guide[name].y - a.y;
      const u = result[name].x - b.x, v = result[name].y - b.y;
      dot += x*u + y*v;
      cross += x*v - y*u;
      length += x*x + y*y;
    }
    const valid = length > .001 && Math.hypot(dot,cross) > .001;
    const cos = valid ? dot / length : 1, sin = valid ? cross / length : 0;
    featureNames.forEach((name, i) => {
      if (marks[i]) return;
      const x = guide[name].x - a.x, y = guide[name].y - a.y;
      result[name] = {x:b.x + cos*x - sin*y, y:b.y + sin*x + cos*y};
    });
    return result;
  }

  function mark(point) {
    if (selectedPoints.length === 1 && point && selectedPoints[0] && (point.x <= selectedPoints[0].x || Math.hypot(point.x - selectedPoints[0].x, point.y - selectedPoints[0].y) < 2)) {
      el('fit-prompt').textContent = 'Mark the other eye, to the right of your first point.';
      return;
    }
    selectedPoints.push(point);
    cursor = null;
    if (selectedPoints.length < featureNames.length) {
      updateFit();
      return;
    }
    const guide = (newFace || moment?.face || activeFace).guideAnchors;
    const anchors = completeGuide(guide, selectedPoints);
    featureNames.forEach((name, i) => {
      if (selectedPoints[i]) delete draftHiddenFeatures[name];
      else draftHiddenFeatures[name] = true;
    });
    // The manual guide now defines which features are visible.
    replaceProfile = Boolean((newFace || moment?.face || activeFace).profile);
    draftBaseSizes = window.ClownPhoto.measureSizes(moment?.source || current.source, anchors);
    markMomentDirty();
    startRefining(anchors);
  }

  const handles = window.ClownDragPoints(el('fit-handles'), fitPhoto, (feature, point) => {
    if (!draftAnchors || moment?.loading) return;
    markMomentDirty();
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
    queueFitDraw();
  });

  function queueFitDraw() {
    if (fitFrame) return;
    fitFrame = requestAnimationFrame(() => {
      fitFrame = 0;
      if (fitDialog.open && draftAnchors) renderPortrait(fitPhoto, turnAnchors(draftAnchors, draftRotation), draftBaseSizes, draftAdjustments);
    });
  }

  const fitView = window.ClownFitZoom(el('fit-surface'), el('fit-content'), handles.cancelDrag);

  function chooseSizeFeature(feature) {
    const visibility = el('fit-visibility');
    for (const option of sizeFeature.options) {
      const name = option.dataset.label ||= option.text;
      option.text = name + (draftHiddenFeatures[option.value] ? ' (hidden)' : '');
    }
    sizeFeature.value = feature;
    const label = sizeFeature.selectedOptions[0].dataset.label;
    const hidden = Boolean(draftHiddenFeatures[feature]);
    visibility.hidden = feature === 'all';
    visibility.textContent = hidden ? 'Show' : 'Hide';
    visibility.setAttribute('aria-label', visibility.textContent + ' ' + label.toLowerCase());
    sizeSlider.disabled = hidden;
    featureProperty.hidden = !featureNames.includes(feature);
    el('fit-size-label').hidden = !featureProperty.hidden;
    const property = featureProperty.hidden ? 'size' : featureProperty.value;
    const range = sliderRanges[property];
    const value = property === 'size' ? Math.round((draftAdjustments[feature] ?? 1) * 100) :
      Math.round(draftFeatureTransforms[feature]?.[property] ?? 0);
    Object.assign(sizeSlider, {min:range.min, max:range.max, step:range.step, value});
    sizeSlider.setAttribute('aria-label', label + ' ' + property);
    sizeSlider.setAttribute('aria-valuetext', value + range.unit);
    el('fit-size-value').value = value + range.unit;
    for (const dot of el('fit-handles').children) {
      dot.hidden = Boolean(draftHiddenFeatures[dot.dataset.feature]);
      dot.classList.toggle('selected', dot.dataset.feature === feature);
    }
  }

  el('fit-handles').addEventListener('focusin', event => {
    if (event.target.dataset.feature) chooseSizeFeature(event.target.dataset.feature);
  });
  function toggleFeature(feature) {
    if (!draftAnchors || moment?.loading || feature === 'all') return;
    if (draftHiddenFeatures[feature]) delete draftHiddenFeatures[feature];
    else draftHiddenFeatures[feature] = true;
    markMomentDirty();
    chooseSizeFeature(feature);
    queueFitDraw();
  }
  el('fit-visibility').addEventListener('click', () => toggleFeature(sizeFeature.value));
  el('fit-handles').addEventListener('keydown', event => {
    const feature = event.target.dataset.feature;
    if (!feature || moment?.loading || !['Delete', 'Backspace'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    toggleFeature(feature);
    const focus = el('fit-tools').hidden ? el('fit-tools-toggle') : el('fit-visibility');
    focus.focus({preventScroll:true});
  });
  sizeFeature.addEventListener('change', () => chooseSizeFeature(sizeFeature.value));
  featureProperty.addEventListener('change', () => chooseSizeFeature(sizeFeature.value));
  sizeSlider.addEventListener('input', () => {
    if (moment?.loading || sizeSlider.disabled) return;
    markMomentDirty();
    const feature = sizeFeature.value;
    const property = featureProperty.hidden ? 'size' : featureProperty.value;
    if (property === 'size') draftAdjustments[feature] = sizeSlider.valueAsNumber / 100;
    else {
      const shape = {...draftFeatureTransforms[feature], [property]:sizeSlider.valueAsNumber};
      if (shape.rotation || shape.skew) draftFeatureTransforms[feature] = shape;
      else delete draftFeatureTransforms[feature];
    }
    chooseSizeFeature(feature);
    queueFitDraw();
  });

  function showTools(open) {
    el('fit-tools').hidden = !open;
    el('fit-tools-toggle').setAttribute('aria-expanded', String(open));
    fitDialog.classList.toggle('tools-open', open);
  }
  el('fit-tools-toggle').addEventListener('click', () => showTools(el('fit-tools').hidden));
  el('fit-close').addEventListener('click', () => fitDialog.close());

  function setFitMode(mode) {
    stopTapSearch();
    const refining = mode === 'refine';
    const picking = mode === 'pick';
    const surface = el('fit-surface');
    fitDialog.classList.toggle('refining', refining);
    fitDialog.classList.toggle('picking-face', picking);
    el('pick-status').hidden = el('fit-manual').hidden = !picking;
    el('fit-repick').hidden = !refining || !newFace;
    fitDialog.querySelector('.fit-guide').hidden = picking || refining;
    for (const id of ['fit-count', 'fit-progress', 'fit-back', 'fit-target-label']) {
      el(id).hidden = picking || refining;
    }
    for (const id of ['fit-keys', 'fit-marks', 'fit-cancel']) {
      el(id).hidden = refining;
    }
    for (const id of ['drag-instructions', 'fit-handles', 'fit-apply', 'fit-size-tools', 'fit-tools-toggle', 'fit-close']) {
      el(id).hidden = !refining;
    }
    if (moment && picking && (moment.edits.length || moment.changed)) el('fit-apply').hidden = false;
    showTools(false);
    el('fit-remove-face').hidden = !refining || !!newFace || !(moment ? moment.face : hasFaceFit());
    el('fit-restore-face').hidden = !pendingStillRemoval && !(moment && momentPins(moment).some(edit => edit.removed));
    if (refining) el('fit-target-label').textContent = 'Makeup preview';
    el(refining ? 'tools-zoom' : 'guide-zoom').append(viewTools);
    surface.setAttribute('role', refining ? 'group' : 'button');
    surface.tabIndex = refining ? -1 : 0;
    const prompt = picking ? 'pick-status fit-keys' : 'fit-prompt fit-keys';
    surface.setAttribute('aria-describedby', refining ? 'drag-instructions' : prompt);
  }

  function setRotation(degrees) {
    if (!draftAnchors || moment?.loading) return;
    if (degrees !== draftRotation) markMomentDirty();
    draftRotation = degrees % 360;
    if (draftRotation > 180) draftRotation -= 360;
    if (draftRotation < -180) draftRotation += 360;
    const displayed = turnAnchors(draftAnchors, draftRotation);
    const subject = newFace || moment?.face || activeFace;
    handles.show(displayed, photo.width, photo.height, draftRotation === 0, replaceProfile ? null : subject);
    chooseSizeFeature(sizeFeature.value);
    renderPortrait(fitPhoto, displayed, draftBaseSizes, draftAdjustments);
    el('rotation-value').textContent = (draftRotation < 0 ? '−' + -draftRotation : draftRotation) + '°';
    el('rotate-reset').disabled = draftRotation === 0;
  }

  el('rotate-left').addEventListener('click', () => setRotation(draftRotation - 5));
  el('rotate-right').addEventListener('click', () => setRotation(draftRotation + 5));
  el('rotate-reset').addEventListener('click', () => setRotation(0));

  function startRefining(anchors, degrees = 0, title = 'Adjust makeup') {
    draftAnchors = { ...anchors };
    setFitMode('refine');
    el('fit-title').textContent = title;
    sizeFeature.querySelector('[value="cheeks"]').disabled = (newFace || moment?.face || activeFace).look === 'pierrot';
    chooseSizeFeature('all');
    el('fit-surface').setAttribute('aria-label', 'Makeup placement points');
    draftRotation = degrees;
    setRotation(degrees);
    if (moment) showMomentTargets();
    if (!moment || (document.activeElement !== el('moment-position') && !wearerList.contains(document.activeElement))) {
      el('fit-title').focus({ preventScroll: true });
    }
  }

  function startGuide(keyboard) {
    draftAnchors = null;
    draftRotation = 0;
    replaceProfile = false;
    handles.hide();
    setFitMode('guide');
    if (moment) showMomentTargets();
    el('fit-title').textContent = newFace ? 'Mark the new face' : 'Place the points';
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

  function startFacePicker(keyboard) {
    newFace = createFace({anchors:(moment?.face || activeFace).anchors}, 0, false, {});
    draftAnchors = null;
    draftAdjustments = {};
    draftHiddenFeatures = {};
    draftFeatureTransforms = {};
    selectedPoints = [];
    cursor = {x:photo.width / 2, y:photo.height / 2};
    showCursor = keyboard;
    handles.hide();
    fitView.reset();
    setFitMode('pick');
    if (moment) showMomentTargets();
    el('fit-title').textContent = moment && !moment.faces.length ? 'Tap a face' : 'Tap the missed face';
    el('pick-status').textContent = 'Aim for the nose.';
    el('fit-surface').setAttribute('aria-label', 'Choose the missed face');
    renderPortrait(fitPhoto, null);
    drawFitMarks();
    if (!moment || document.activeElement !== el('moment-position')) el('fit-surface').focus({preventScroll:true});
  }

  function stopTapSearch() {
    tapSearch?.abort();
    tapSearch = null;
  }

  function estimateAtTap(point, known) {
    const distance = face => Math.hypot(face.anchors.nose.x - point.x, face.anchors.nose.y - point.y);
    const nearby = known.reduce((best, face) => !best || distance(face) < distance(best) ? face : best, null);
    const short = Math.min(photo.width, photo.height);
    const eyes = nearby?.anchors;
    const span = Math.min(short * 0.55, eyes
      ? Math.hypot(eyes.rightEye.x - eyes.leftEye.x, eyes.rightEye.y - eyes.leftEye.y)
      : short * 0.12);
    // Keep the entire editable fit on the photo, even for a tap near its edge.
    const x = Math.max(span / 2, Math.min(photo.width - span / 2, point.x));
    const y = Math.max(0, Math.min(photo.height - 1.07 * span, point.y - 0.65 * span));
    return window.ClownPhoto.template(x, y, span);
  }

  async function fitAtTap(point) {
    stopTapSearch();
    const job = new AbortController();
    tapSearch = job;
    const portrait = current;
    const source = moment?.source || portrait.source;
    const known = moment ? moment.faces.filter(face => face.detected || face.manuallyPlaced) : portrait.faces.filter(face => !face.removed && (face.detected || face.manuallyPlaced || portrait.isSample));
    cursor = point;
    showCursor = true;
    drawFitMarks();
    el('pick-status').textContent = 'Finding the eyes, nose, and mouth…';
    async function locate() {
      const hit = await window.ClownMesh.detectAt(source, point, known, job.signal);
      if (hit) {
        const face = window.ClownPhoto.profileFromMesh(hit, source.width, source.height);
        const knownProfiles = known.filter(f => f.profile && f.geometry?.mesh).map(f => f.geometry);
        if (window.ClownPhoto.profileFacesFromMesh([...knownProfiles, face], source.width, source.height).includes(face)) return face;
      }
      if (window.ClownMesh.faceAtPoint(known, point)) return null;
      // A turned head can have a recognizable eyelid even when the mesh misses it.
      const candidates = await window.ClownPhoto.animationFaces(source, job.signal, {search:true,sequence:Boolean(portrait.animation)});
      return window.ClownMesh.faceAtPoint(candidates.filter(face =>
        !known.some(person => window.ClownMesh.sameFace(person, face))), point);
    }

    let result, timer;
    try {
      result = await Promise.race([
        locate(),
        new Promise(resolve => { timer = setTimeout(() => resolve(null), 4000); })
      ]);
    } catch {
      // A tap still provides a useful starting fit if the model is unavailable.
    } finally {
      clearTimeout(timer);
    }
    if (tapSearch !== job || current !== portrait || !fitDialog.open) return;
    stopTapSearch();
    if (!result && window.ClownMesh.faceAtPoint(known, point)) {
      el('pick-status').textContent = 'That face already has paint. Tap another face.';
      return;
    }
    const anchors = result?.anchors || estimateAtTap(point, known);
    draftBaseSizes = window.ClownPhoto.measureSizes(source, anchors);
    newFace = createFace(result || {anchors}, 0, Boolean(result), draftBaseSizes);
    if (moment) {
      markMomentDirty();
      newFace.added = true;
      if (!moment.discover) newFace.subjectIndex = moment.initialSubject;
    }
    startRefining(anchors, 0, result ? 'Check the fit' : 'Check estimated fit');
    fitView.frameFace(anchors, photo.width, photo.height);
    if (moment) showMomentTargets();
  }

  function mergeMomentEdits(faces, edits) {
    const visible = faces.filter(face => face.detected || face.manuallyPlaced);
    for (const edit of edits) {
      const at = visible.findIndex(face =>
        !face.editId && (!edit.added && edit.subjectIndex != null && face.subjectIndex != null
          ? face.subjectIndex === edit.subjectIndex
          : window.ClownMesh.sameFace({anchors:face.guideAnchors}, {anchors:edit.guideAnchors})));
      const original = at < 0 ? null : visible[at];
      const wearer = current.faces[edit.subjectIndex];
      const face = {...original, ...edit, wearerId:original?.wearerId || edit.manualWearerId,
        customLook:edit.look, customIntensity:edit.intensity,
        look:edit.look ?? wearer?.look ?? original?.look ?? current.faces[0].look,
        intensity:edit.intensity ?? wearer?.intensity ?? original?.intensity ?? current.faces[0].intensity, manuallyPlaced:true};
      if (at < 0) visible.push(face);
      else visible[at] = face;
    }
    return visible;
  }

  function momentPins(session) {
    if (session.discover) return session.edits;
    if (session.allPins !== session.edits) {
      session.allPins = session.edits;
      session.soloPins = session.edits.filter(pin => pin.subjectIndex === session.initialSubject);
    }
    return session.soloPins;
  }

  function markMomentDirty() {
    if (!moment || moment.dirty) return;
    moment.dirty = true;
    moment.rail.pins([...momentPins(moment), {frameIndex:moment.index}]);
    el('moment-hint').textContent = 'Pinned here. Similar frames follow this fit.';
  }

  function stashMoment() {
    if (!moment || !moment.dirty || !draftAnchors) return;
    const face = newFace || moment.face;
    if (!face) return;
    const guide = newFace && !face.detected ? draftAnchors : face.guideAnchors;
    const editId = face.editId || ++moment.nextId;
    const added = Boolean(newFace || face.added);
    const edit = {
      editId, frameIndex:moment.index, slot:face.slot, guideAnchors:guide,
      anchors:{...draftAnchors}, rotation:draftRotation, baseSizes:draftBaseSizes,
      adjustments:{...draftAdjustments}, hiddenFeatures:{...draftHiddenFeatures},
      featureTransforms:{...draftFeatureTransforms}, look:face.customLook, intensity:face.customIntensity,
      subjectIndex:face.subjectIndex ?? (!moment.discover ? moment.initialSubject : undefined),
      added, manualWearerId:added ? face.manualWearerId || 'manual:' + editId : undefined,
      geometry:face.geometry, ...featureVisibility(face),
      replaceProfile:replaceProfile || face.replaceProfile
    };
    if (edit.replaceProfile) {
      Object.assign(edit, featureVisibility({}));
      edit.geometry = window.ClownMesh.referenceFace();
    }
    const at = moment.edits.findIndex(entry => entry.editId === edit.editId);
    moment.edits = at < 0 ? [...moment.edits,edit] : moment.edits.map((old,i) => i === at ? edit : old);
    Object.assign(face,edit,{manuallyPlaced:true});
    if (newFace) {
      face.wearerId ||= edit.manualWearerId;
      moment.faces.push(face);
      addWearerCard(moment,{id:face.wearerId,frameIndex:moment.index,anchors:guide},moment.source);
    }
    moment.face = face;
    moment.changed = true;
    newFace = null;
    moment.dirty = false;
    moment.rail.pins(momentPins(moment));
  }

  function showMomentTargets() {
    const box = el('moment-targets');
    box.replaceChildren();
    const visible = !!moment && !moment.loading && fitDialog.classList.contains('refining');
    box.hidden = !visible;
    el('moment-add').hidden = !visible;
    const selected = newFace || moment?.face;
    el('moment-look-label').hidden = el('moment-intensity-label').hidden = !visible || !selected;
    el('moment-revert').hidden = !visible || !selected?.editId;
    for (const button of wearerList.children) {
      const id = moment?.loading ? moment.requestedWearer : selected?.wearerId;
      button.setAttribute('aria-pressed',String(button.dataset.wearerId === id));
    }
    if (!visible) return;
    if (selected) {
      momentLook.value = selected.look;
      momentIntensity.value = selected.intensity;
      el('moment-intensity-value').value = selected.intensity + '%';
    }
    for (const [index,face] of moment.faces.entries()) {
      if (face === selected) continue;
      const a = face.anchors;
      const span = Math.max(8,Math.hypot(a.rightEye.x-a.leftEye.x,a.rightEye.y-a.leftEye.y));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'moment-person';
      button.dataset.face = index;
      button.setAttribute('aria-keyshortcuts','Shift+F10');
      const label = moment.wearerCards.get(face.wearerId)?.label || 'Face ' + (index+1);
      button.setAttribute('aria-label','Edit ' + label.toLowerCase() + ' at this moment');
      button.style.left = 100 * (a.leftEye.x+a.rightEye.x+a.nose.x) / (3*photo.width) + '%';
      button.style.top = 100 * ((a.leftEye.y+a.rightEye.y)/2+a.mouth.y) / (2*photo.height) + '%';
      button.style.width = Math.min(100,190*span/photo.width) + '%';
      button.style.height = Math.min(100,210*span/photo.height) + '%';
      const number = document.createElement('span');
      number.textContent = moment.wearerCards.get(face.wearerId)?.number ?? index+1;
      button.append(number);
      button.addEventListener('click', event => {
        event.stopPropagation();
        stashMoment();
        moment.requestedWearer = face.wearerId;
        chooseMomentFace(face);
      });
      box.append(button);
    }
  }

  function chooseMomentFace(face, keyboard = false) {
    newFace = null;
    moment.face = face || null;
    moment.dirty = false;
    replaceProfile = false;
    if (!face) {
      if (moment.removalHere) {
        draftAnchors = null;
        showRemovalPreview();
        el('moment-hint').textContent = 'Choose another moment or tap Done.';
      } else {
        startFacePicker(keyboard);
        el('moment-hint').textContent = 'No face found at this moment.';
      }
      return;
    }
    if (face.wearerId) moment.requestedWearer = face.wearerId;
    draftBaseSizes = face.baseSizes;
    draftAdjustments = {...face.adjustments};
    draftHiddenFeatures = {...face.hiddenFeatures};
    draftFeatureTransforms = {...face.featureTransforms};
    const feature = moment.sizeFeature || 'all';
    startRefining(face.anchors,face.rotation);
    if (!sizeFeature.querySelector('[value="' + feature + '"]').disabled) chooseSizeFeature(feature);
    el('moment-hint').textContent = face.editId ? 'Pinned here. Similar frames follow this fit.' :
      face.propagated ? 'Following a pin. Adjust to pin this frame too.' :
      moment.faces.length > 1 ? 'Choose a face. Your edits follow it in similar frames.' :
      'Adjust once. The fit follows this face in similar frames.';
    showMomentTargets();
  }

  function momentObservations(canvas, records) {
    return records.map(record => {
      const wearer = current.faces[record.subjectIndex];
      const face = createFace(record,0,true,wearer?.baseSizes || window.ClownPhoto.measureSizes(canvas,record.anchors));
      if (wearer) {
        face.look = wearer.look;
        face.intensity = wearer.intensity;
        face.rotation = wearer.rotation;
        face.adjustments = {...wearer.adjustments};
        face.hiddenFeatures = wearer.hiddenFeatures;
        face.featureTransforms = wearer.featureTransforms;
        face.anchors = window.ClownGifRender.fitPoints(wearer.guideAnchors,wearer.anchors,record.anchors,0);
      }
      face.lookSource = record.lookSource;
      if (!wearer && face.lookSource != null) face.look = current.faces[face.lookSource].look;
      face.subjectIndex = record.subjectIndex;
      face.slot = record.slot;
      face.wearerId = record.wearerId;
      return face;
    });
  }

  function applyMomentPlacements(faces, placements, pins) {
    const visible = faces.filter(face => face.detected || face.manuallyPlaced);
    const applied = new Set();
    const removals = [];
    for (const {edit,slot,subjectIndex,basis,anatomy,exact,shadowedEditId} of placements) {
      if (edit.removed) {
        removals.push({slot,subjectIndex,anatomy,added:edit.added});
        applied.add(edit.editId);
        if (shadowedEditId != null) applied.add(shadowedEditId);
        continue;
      }
      const pin = exact && pins.find(pin => pin.editId === edit.editId);
      const fit = pin || edit;
      const at = slot < 0 ? -1 : visible.findIndex(face => (face.slot ?? face.subjectIndex) === slot);
      const raw = visible[at];
      const wearer = current.faces[subjectIndex];
      const face = {...fit, ...raw, slot, subjectIndex, editId:pin?.editId, propagated:!pin,
        wearerId:raw?.wearerId || fit.manualWearerId,
        guideAnchors:pin ? pin.guideAnchors : anatomy,
        anchors:pin ? pin.anchors : window.ClownGifRender.fitPoints(basis,fit.anchors,anatomy,0),
        adjustments:fit.adjustments, baseSizes:fit.baseSizes, rotation:fit.rotation, added:fit.added,
        hiddenFeatures:fit.hiddenFeatures ?? wearer?.hiddenFeatures,
        featureTransforms:fit.featureTransforms ?? wearer?.featureTransforms,
        replaceProfile:fit.replaceProfile, manuallyPlaced:true, customLook:fit.look, customIntensity:fit.intensity,
        look:fit.look ?? raw?.look ?? wearer?.look ?? current.faces[0].look,
        intensity:fit.intensity ?? raw?.intensity ?? wearer?.intensity ?? current.faces[0].intensity};
      if (pin) {
        Object.assign(face,featureVisibility(pin),{geometry:pin.geometry});
        applied.add(pin.editId);
      }
      if (fit.replaceProfile) Object.assign(face,featureVisibility({}),{geometry:window.ClownMesh.referenceFace()});
      if (at < 0) visible.push(face);
      else visible[at] = face;
    }
    const pending = pins.filter(pin => !applied.has(pin.editId));
    // The paused poster can draw before the tracking pass finishes. Honor an
    // exact-frame removal even when there is no cached placement for it yet.
    for (const pin of pending.filter(pin => pin.removed)) {
      removals.push({slot:pin.slot,subjectIndex:pin.subjectIndex,anatomy:pin.guideAnchors,added:pin.added});
    }
    return mergeMomentEdits(visible,pending.filter(pin => !pin.removed)).filter(face =>
      !removals.some(({slot,subjectIndex,anatomy,added}) => {
        if (slot >= 0) return (face.slot ?? face.subjectIndex) === slot;
        if (!added && subjectIndex != null) return face.subjectIndex === subjectIndex;
        return window.ClownMesh.sameFace({anchors:face.guideAnchors},{anchors:anatomy});
      }));
  }

  function displayMoment(session,index,canvas,faces,keyboard,placements = []) {
    const previousFace = session.face;
    const selected = previousFace?.subjectIndex ?? session.initialSubject;
    const edits = momentPins(session).filter(entry => entry.frameIndex === index);
    const visible = applyMomentPlacements(faces,placements,edits);
    session.faces = session.discover ? visible : visible.filter(f => f.subjectIndex === session.initialSubject);
    for (const face of session.faces) {
      face.defaultLook = face.look;
      face.defaultIntensity = face.intensity;
      const style = session.wearerStyles[face.wearerId];
      face.look = style?.look ?? face.look;
      face.intensity = style?.intensity ?? face.intensity;
    }
    session.source = canvas;
    session.removalHere = placements.some(entry => entry.edit.removed) || edits.some(edit => edit.removed);
    session.index = index;
    session.loading = false;
    fitDialog.classList.remove('moment-loading');
    el('moment-add').disabled = el('fit-apply').disabled = false;
    el('fit-surface').removeAttribute('aria-busy');
    const saved = current.lastMoment === index && session.faces.find(f => f.editId && f.editId === current.lastMomentFace);
    const sameWearer = session.requestedWearer && session.faces.find(face => face.wearerId === session.requestedWearer);
    chooseMomentFace(sameWearer || saved || session.faces.find(f => f.subjectIndex === selected) || session.faces[0],keyboard);
    if (session.addRequested && !newFace) startFacePicker(keyboard);
    session.addRequested = false;
  }

  function wearerThumbnail(session, button, canvas, {id, frameIndex, anchors, profileSpan}) {
    const {leftEye,rightEye,nose,mouth} = anchors;
    const eyeSpan = Math.hypot(rightEye.x-leftEye.x,rightEye.y-leftEye.y);
    const dy = Math.abs(mouth.y-(leftEye.y+rightEye.y)/2);
    const edge = Math.min(canvas.width,canvas.height,Math.max(16,2.2*(profileSpan || eyeSpan),2.8*dy));
    const x = clamp((leftEye.x+rightEye.x+nose.x)/3-edge/2,canvas.width-edge);
    const y = clamp(((leftEye.y+rightEye.y)/2+mouth.y)/2-edge*.55,canvas.height-edge);
    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = 72;
    thumb.getContext('2d').drawImage(canvas,x,y,edge,edge,0,0,72,72);
    const image = button.querySelector('img');
    image.src = thumb.toDataURL('image/webp',.8);
    image.hidden = false;
    session.thumbnails.set(id+':'+frameIndex,image.src);
  }

  function addWearerCard(session,record,canvas) {
    const {id,frameIndex} = record;
    if (session.wearerCards.has(id)) return;
    const number = session.wearerCards.size+1;
    const label = 'Face ' + number;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'clip-wearer';
    button.dataset.wearerId = id;
    button.dataset.frameIndex = frameIndex;
    button.setAttribute('aria-pressed',String(session.face?.wearerId === id));
    const image = document.createElement('img');
    image.alt = '';
    const cached = session.thumbnails.get(id+':'+frameIndex);
    if (cached) image.src = cached;
    image.hidden = !cached;
    const text = document.createElement('span');
    text.textContent = label;
    button.append(image,text);
    button.addEventListener('click',() => {
      stashMoment();
      session.requestedWearer = id;
      const face = !session.loading && session.faces.find(face => face.wearerId === id);
      if (face) chooseMomentFace(face);
      else session.rail.select(frameIndex,true);
    });
    session.wearerCards.set(id,{button,label,number});
    wearerList.append(button);
    if (canvas) {
      wearerThumbnail(session,button,canvas,record);
      el('clip-wearer-status').textContent = '';
    }
    return button;
  }

  function scanClipWearers(session,clip) {
    const signal = session.wearerController.signal;
    const status = el('clip-wearer-status');
    status.textContent = 'Finding faces across the clip…';
    return window.ClownGifRender.trackedWearers(clip,session.portrait.faces,session.discover,signal).then(records => {
      signal.throwIfAborted();
      const byFrame = new Map();
      const added = momentPins(session).filter(edit => edit.added && !edit.removed);
      for (const record of [...records,...added.map(edit => ({
        id:edit.manualWearerId, frameIndex:edit.frameIndex, anchors:edit.guideAnchors, profileSpan:edit.profileSpan
      }))]) {
        if (!record.id || (!session.discover && record.subjectIndex !== session.initialSubject &&
            !record.id.startsWith('manual:'))) continue;
        const button = addWearerCard(session,record);
        if (!button?.querySelector('img').hidden) continue;
        if (!byFrame.has(record.frameIndex)) byFrame.set(record.frameIndex,[]);
        byFrame.get(record.frameIndex).push({button,record});
      }
      status.textContent = session.wearerCards.size ? '' : 'No faces found yet.';
      showMomentTargets();
      if (byFrame.size) {
        (async() => {
          for await (const {canvas,index} of clip.frames(signal,[...byFrame.keys()].sort((a,b)=>a-b))) {
            signal.throwIfAborted();
            for (const {button,record} of byFrame.get(index)) wearerThumbnail(session,button,canvas,record);
          }
        })().catch(()=>{});
      }
    }).catch(() => {
      if (!signal.aborted) status.textContent = 'Scrub to a frame to find a face.';
    });
  }

  function openMomentEditor(keyboard,add,all) {
    const portrait = current, clip = current.animation, reference = clip.fitFrameIndex || 0;
    const edits = [...(current.momentEdits || [])];
    const session = moment = {portrait,index:reference,source:portrait.source,faces:[],edits,
      initialSubject:current.faces.indexOf(activeFace),addRequested:add,
      nextId:Math.max(0,...edits.map(e=>e.editId)),discover:all || portrait.modeOverride !== false,
      wearerController:new AbortController(),wearerCards:new Map(),wearerStyles:{...portrait.wearerStyles},
      thumbnails:portrait.wearerThumbnails ||= new Map(),
      requestedWearer:portrait.lastWearer};
    const poster = () => portrait.faces.map((face,subjectIndex)=>({...face,subjectIndex,wearerId:subjectWearerId(subjectIndex)}));
    fitDialog.classList.add('with-moments');
    el('clip-wearers').hidden = false;
    el('clip-moments').hidden = false;
    session.rail = window.ClownMoments(clip,reference,async (index,canvas,signal) => {
      let faces, placements = [];
      await session.wearerScan;
      signal.throwIfAborted();
      const edits = momentPins(session);
      if (edits.length) {
        const resolved = await window.ClownGifRender.previewEdits(clip,index,edits,
          portrait.faces,session.discover,signal);
        signal.throwIfAborted();
        faces = momentObservations(canvas,resolved.records);
        placements = resolved.placements;
        session.posterFit = {edits:session.edits, mode:portrait.modeOverride,
          subject:session.initialSubject, placements:resolved.posterPlacements};
      } else {
        const raw = await window.ClownGifRender.trackedFacesAt(clip,index,portrait.faces,session.discover,signal);
        faces = momentObservations(canvas,raw);
      }
      if (moment !== session || signal.aborted) return;
      displayMoment(session,index,canvas,faces,false,placements);
    },() => {
      if (session.face) session.sizeFeature = sizeFeature.value;
      stashMoment();
      stopTapSearch();
      session.loading = true;
      fitDialog.classList.add('moment-loading');
      el('moment-add').disabled = el('fit-apply').disabled = true;
      el('fit-surface').setAttribute('aria-busy','true');
      el('moment-hint').textContent = 'Finding faces at this moment…';
      showMomentTargets();
    },() => {
      if (session !== moment) return;
      session.rail.readout(session.index);
      session.loading = false;
      fitDialog.classList.remove('moment-loading');
      el('moment-add').disabled = el('fit-apply').disabled = false;
      el('fit-surface').removeAttribute('aria-busy');
      chooseMomentFace(session.face,keyboard);
      el('moment-hint').textContent = 'Couldn’t open that moment. Try another.';
    });
    session.wearerScan = scanClipWearers(session,clip);
    session.rail.pins(momentPins(session));
    if (momentPins(session).length || (current.lastMoment != null && current.lastMoment !== reference)) {
      renderPortrait(fitPhoto,null);
      session.rail.select(current.lastMoment ?? reference,true);
    } else displayMoment(session,reference,portrait.source,poster(),keyboard);
  }

  function closeMomentEditor() {
    if (!moment) return;
    moment.wearerController.abort();
    moment.rail.close();
    moment = null;
    fitDialog.classList.remove('with-moments','moment-loading');
    el('clip-moments').hidden = true;
    el('clip-wearers').hidden = true;
    wearerList.replaceChildren();
    el('clip-wearer-status').textContent = '';
    el('fit-apply').disabled = false;
    el('fit-surface').removeAttribute('aria-busy');
    showMomentTargets();
  }

  el('moment-add').addEventListener('click',event => {
    if (!moment || moment.loading) return;
    stashMoment();
    startFacePicker(event.detail === 0);
  });
  el('moment-revert').addEventListener('click',() => {
    const face = moment?.face;
    if (!face?.editId || moment.loading) return;
    moment.edits = moment.edits.filter(edit => edit.editId !== face.editId);
    moment.changed = true;
    moment.dirty = false;
    moment.rail.pins(momentPins(moment));
    moment.rail.select(moment.index,true);
  });
  for (const [value,label] of Object.entries(styles)) momentLook.add(new Option(label,value));
  function changeMomentMakeup(changes) {
    if (!moment || moment.loading || !draftAnchors) return;
    const face = newFace || moment.face;
    if (!face) return;
    if (face.wearerId && !face.wearerId.startsWith('manual:')) {
      const style = {...moment.wearerStyles[face.wearerId],...changes};
      if (style.look == null) delete style.look;
      if (Object.keys(style).length) moment.wearerStyles[face.wearerId] = style;
      else delete moment.wearerStyles[face.wearerId];
      face.look = style.look ?? face.defaultLook;
      face.intensity = style.intensity ?? face.defaultIntensity;
    } else {
      if (Object.hasOwn(changes,'look')) {
        face.customLook = changes.look;
        face.look = changes.look ?? current.faces[face.lookSource ?? face.subjectIndex ?? 0].look;
      }
      if (changes.intensity != null) face.intensity = face.customIntensity = changes.intensity;
      if (face.manualWearerId && !newFace) {
        moment.edits = moment.edits.map(pin => pin.manualWearerId === face.manualWearerId && !pin.removed
          ? {...pin,...changes} : pin);
      } else markMomentDirty();
    }
    moment.changed = moment.styleChanged = true;
    sizeFeature.querySelector('[value="cheeks"]').disabled = face.look === 'pierrot';
    if (sizeFeature.value === 'cheeks' && face.look === 'pierrot') chooseSizeFeature('all');
    el('moment-intensity-value').value = face.intensity + '%';
    queueFitDraw();
  }
  momentLook.addEventListener('change',() => changeMomentMakeup({look:momentLook.value || undefined}));
  momentIntensity.addEventListener('input',() => changeMomentMakeup({intensity:momentIntensity.valueAsNumber}));

  function openPlacement(keyboard, trigger = el('place'), {add = false, all = trigger === clipFacesButton} = {}) {
    if (document.querySelector('dialog[open]')) return;
    stopGroupSearch();
    newFace = null;
    pendingStillRemoval = null;
    replaceProfile = false;
    placementTrigger = trigger;
    // Establish the return target even in browsers that don't focus clicked buttons.
    placementTrigger.focus({ preventScroll: true });
    el('place').classList.remove('fit-suggested');
    el('placement-tip').textContent = '';
    el('fit-cancel').textContent = trigger.hasAttribute('data-look') ? 'Skip for now' : 'Cancel';
    fitPhoto.width = photo.width;
    fitPhoto.height = photo.height;
    fitView.reset();
    el('fit-surface').style.setProperty('--fit-aspect', fitPhoto.width / fitPhoto.height);
    const subject = newFace || moment?.face || activeFace;
    draftBaseSizes = subject.baseSizes;
    draftAdjustments = { ...subject.adjustments };
    draftHiddenFeatures = {...subject.hiddenFeatures};
    draftFeatureTransforms = {...subject.featureTransforms};
    featureProperty.value = 'size';
    fitDialog.showModal();
    if (current.animation) {
      suspendPreview();
      updateGifControls();
    }
    if (current.animation?.frameCount > 1) {
      openMomentEditor(keyboard,add,all);
      return;
    }
    if (add || activeFace.removed) {
      startFacePicker(keyboard);
    } else if (hasFaceFit()) {
      startRefining(activeFace.anchors, activeFace.rotation);
      fitView.frameFace(turnAnchors(activeFace.anchors, activeFace.rotation), photo.width, photo.height);
    } else startGuide(keyboard);
  }
  el('place').addEventListener('click', async event => {
    const id = loadId;
    if (await portraitReady() && id === loadId) openPlacement(event.detail === 0);
  });
  clipFacesButton.addEventListener('click',event => {
    if (current?.animation?.frameCount > 1) openPlacement(event.detail === 0,clipFacesButton);
  });

  function keyboardAction(event) {
    return event.type === 'keydown' || (event.type === 'click' && event.detail === 0);
  }

  function previewActions(target,event) {
    if (previewActionsButton.disabled || document.querySelector('dialog[open]') ||
        target.closest('.preview-progress,.drop-banner')) return;
    const marker = target.closest('.face-target');
    const face = current?.faces[marker?.dataset.face];
    const hasClip = current?.animation?.frameCount > 1;
    const isUpload = current && !current.isSample;
    const openFit = (options,remove = false) => async () => {
      const id = loadId;
      if (!await portraitReady() || id !== loadId || document.querySelector('dialog[open]')) return;
      if (face && current.faces.includes(face)) selectRegisteredFace(face);
      const trigger = marker?.isConnected ? marker : previewActionsButton;
      openPlacement(keyboardAction(event),trigger,options);
      if (remove) el('fit-remove-face').click();
    };
    const items = [{label:marker ? 'Adjust this face' : 'Adjust placement',action:openFit()}];
    if (hasClip) items.push({label:'Faces in this clip',action:openFit({all:true})});
    if (isUpload) {
      items.push({id:'toggle-group',label:'Show all faces',checked:current.group,action:toggleGroupMode});
      items.push({label:'Add face',action:openFit({add:true,all:true})});
      const fitted = face ? face.detected || face.manuallyPlaced : hasFaceFit();
      if (!hasClip && fitted) items.push({label:'Remove face',danger:true,action:openFit(undefined,true)});
      if (current.removedFaces?.length || current.momentEdits?.some(edit => edit.removed)) {
        items.push({label:'Restore face',action:restoreRemovedFace});
      }
      items.push({label:'Use sample',action:useSample});
    }
    return {label:hasClip ? 'Clip actions' : 'Photo actions',items,focus:previewActionsButton};
  }

  previewActionsButton.addEventListener('click',event => {
    editorActions.open(previewActions(previewActionsButton,event),{anchor:previewActionsButton});
  });
  editorActions.attach(previewActionsButton,previewActions);
  editorActions.attach(el('stage'),previewActions);

  function openFeatureTools(feature,property) {
    showTools(true);
    featureProperty.value = property;
    chooseSizeFeature(feature);
    sizeSlider.focus({preventScroll:true});
  }

  function placementActions(target,event) {
    if (!fitDialog.open || moment?.loading || !fitDialog.classList.contains('refining')) return;
    const focus = el('fit-tools-toggle');
    const restore = el('fit-restore-face');
    if (pendingStillRemoval || (!draftAnchors && moment?.removalHere)) {
      return {label:'Face actions',focus,items:[{label:'Restore face',action:()=>restore.click()}]};
    }
    if (!draftAnchors) return;
    const point = target.closest('.drag-point');
    const feature = point?.dataset.feature;
    if (feature) {
      const items = [
        {label:'Resize paint',action:()=>openFeatureTools(feature,'size')},
        {label:'Rotate paint',action:()=>openFeatureTools(feature,'rotation')},
        {label:'Skew paint',action:()=>openFeatureTools(feature,'skew')},
        {label:'Hide paint',action:()=>{
          toggleFeature(feature);
          const button = el('fit-tools').hidden ? focus : el('fit-visibility');
          button.focus({preventScroll:true});
        }}
      ];
      return {label:point.dataset.label+' actions',items,focus,beforeOpen:handles.cancelDrag};
    }
    const marker = target.closest('.moment-person');
    const face = moment?.faces[marker?.dataset.face];
    const pickFace = action => () => {
      if (face) {
        stashMoment();
        chooseMomentFace(face,keyboardAction(event));
      }
      action();
    };
    const items = [
      {label:'Placement tools',action:pickFace(()=>openFeatureTools('all','size'))},
      {label:'Place points again',action:pickFace(()=>startGuide(keyboardAction(event)))}
    ];
    if (!newFace) {
      items.push({label:'Add face',action:()=>{ stashMoment(); startFacePicker(keyboardAction(event)); }});
      if (!el('fit-remove-face').hidden) {
        items.push({label:'Remove face',danger:true,action:pickFace(()=>el('fit-remove-face').click())});
      }
      if (!restore.hidden) items.push({label:'Restore face',action:()=>restore.click()});
    }
    return {label:'Placement actions',items,focus};
  }

  editorActions.attach(el('fit-surface'),placementActions);
  const clamp = (value, max) => Math.max(0, Math.min(max, value));
  el('fit-surface').addEventListener('click', event => {
    if (moment?.loading || pendingStillRemoval || (moment && !moment.face && !newFace)) return;
    if (draftAnchors) {
      if (event.target === fitPhoto && !el('fit-tools').hidden) setRotation(draftRotation + 5);
      return;
    }
    const bounds = el('fit-photo').getBoundingClientRect();
    showCursor = false;
    const point = {
      x: clamp((event.clientX - bounds.left) / bounds.width, 1) * photo.width,
      y: clamp((event.clientY - bounds.top) / bounds.height, 1) * photo.height
    };
    if (fitDialog.classList.contains('picking-face')) fitAtTap(point);
    else mark(point);
  });
  el('fit-surface').addEventListener('keydown', event => {
    if (draftAnchors || moment?.loading || (moment && !moment.face && !newFace)) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      showCursor = true;
      if (fitDialog.classList.contains('picking-face')) fitAtTap(cursor);
      else mark(cursor);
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
  el('fit-absent').addEventListener('click', event => {
    if (moment?.loading) return;
    showCursor = event.detail === 0;
    mark(null);
    if (!draftAnchors) el('fit-surface').focus({preventScroll:true});
  });
  el('fit-use-current').addEventListener('click', () => {
    const face = moment?.face || activeFace;
    draftBaseSizes = face.baseSizes;
    startRefining(face.anchors, face.rotation);
  });
  el('fit-manual').addEventListener('click', event => startGuide(event.detail === 0));
  el('fit-repick').addEventListener('click', event => startFacePicker(event.detail === 0));
  el('fit-replace').addEventListener('click', event => startGuide(event.detail === 0));
  function showRemovalPreview() {
    setFitMode('refine');
    if (moment) showMomentTargets();
    handles.hide();
    for (const id of ['drag-instructions','fit-size-tools','fit-remove-face']) el(id).hidden = true;
    el('fit-surface').setAttribute('aria-label','Preview with face removed');
    el('fit-surface').removeAttribute('aria-describedby');
    fitView.reset();
    renderPortrait(fitPhoto,draftAnchors);
    el('fit-title').textContent = 'Face removed';
    if (document.activeElement !== el('moment-position')) el('fit-title').focus({preventScroll:true});
  }

  function refreshMomentAfterRemoval() {
    moment.changed = true;
    moment.dirty = false;
    moment.rail.pins(momentPins(moment));
    moment.rail.select(moment.index, true);
  }

  el('fit-remove-face').addEventListener('click', () => {
    if (newFace || !draftAnchors || moment?.loading) return;
    if (moment) {
      stashMoment();
      const face = moment.face;
      if (!face) return;
      // Store a separate removal so undo can uncover existing placement pins.
      moment.edits = [...moment.edits, {
        editId:++moment.nextId, removed:true, frameIndex:moment.index, slot:face.slot,
        subjectIndex:face.subjectIndex ?? (!moment.discover ? moment.initialSubject : undefined),
        guideAnchors:face.guideAnchors, anchors:face.anchors, added:face.added,
        ...featureVisibility(face)
      }];
      refreshMomentAfterRemoval();
      return;
    }
    pendingStillRemoval = activeFace;
    showRemovalPreview();
  });

  el('fit-restore-face').addEventListener('click', () => {
    if (pendingStillRemoval) {
      pendingStillRemoval = null;
      startRefining(draftAnchors,draftRotation);
    } else if (moment && !moment.loading) {
      const pin = momentPins(moment).filter(edit => edit.removed).at(-1);
      if (!pin) return;
      stashMoment();
      moment.edits = moment.edits.filter(edit => edit !== pin);
      refreshMomentAfterRemoval();
    }
  });

  function restoreRemovedFace() {
    if (!current || el('preview').getAttribute('aria-busy') === 'true') return;
    const pin = current.momentEdits?.filter(edit => edit.removed).at(-1);
    if (pin) {
      current.momentEdits = current.momentEdits.filter(edit => edit !== pin);
    } else {
      const face = current.removedFaces?.pop();
      if (!face) return;
      face.removed = false;
      selectRegisteredFace(face);
    }
    refreshGroupControls();
    el('placement-tip').textContent = 'Face restored.';
    compare(true);
  }

  el('fit-apply').addEventListener('click', () => {
    if (pendingStillRemoval) {
      (current.removedFaces ||= []).push(pendingStillRemoval);
      pendingStillRemoval.removed = true;
      const next = current.group && current.faces.find(face => !face.removed);
      if (next) selectRegisteredFace(next);
      pendingStillRemoval = null;
      refreshGroupControls();
      el('placement-tip').textContent = 'Face removed.';
      fitDialog.close();
      compare(true);
      return;
    }
    if (moment) {
      if (moment.loading || moment.portrait !== current) return;
      stashMoment();
      if (moment.discover && current.modeOverride === false && moment.changed) {
        current.group = true;
        current.modeOverride = true;
      }
      current.momentEdits = moment.edits;
      if (moment.styleChanged) current.wearerStyles = moment.wearerStyles;
      current.posterFit = moment.posterFit;
      current.lastMoment = moment.index;
      current.lastMomentFace = moment.face?.editId;
      current.lastWearer = moment.face?.wearerId;
      const selected = moment.face?.subjectIndex;
      selectRegisteredFace(current.faces[selected] || current.faces[moment.initialSubject] || current.faces[0]);
      refreshGroupControls();
      el('placement-tip').textContent = moment.styleChanged ? 'Makeup saved.' : 'Fit saved.';
      fitDialog.close();
      compare(true);
      return;
    }
    if (!draftAnchors) return;
    if (newFace) {
      if (hasFaceFit() || current.faces.some(face => !face.removed && (face.detected || face.manuallyPlaced))) {
        current.faces.push(newFace);
        current.group = true;
        current.modeOverride = true;
      } else {
        const slot = activeFace.removed ? current.faces.length : current.faces.indexOf(activeFace);
        current.faces[slot] = newFace;
      }
      activeFace = newFace;
      if (newFace.detected) {
        current.detected = true;
        if (current.animation) current.animation.fitDetected = true;
      }
      newFace = null;
    }
    if (replaceProfile) {
      Object.assign(activeFace, featureVisibility({}));
      activeFace.geometry = window.ClownMesh.referenceFace();
    }
    if (!activeFace.detected || replaceProfile) activeFace.guideAnchors = draftAnchors;
    activeFace.anchors = draftAnchors;
    activeFace.rotation = draftRotation;
    activeFace.baseSizes = draftBaseSizes;
    activeFace.adjustments = draftAdjustments;
    activeFace.hiddenFeatures = draftHiddenFeatures;
    activeFace.featureTransforms = draftFeatureTransforms;
    activeFace.manuallyPlaced = true;
    refreshGroupControls();
    if (!current.bodyPose && !current.detected && !current.isSample) offerBodyArt(current);
    if (!current.pickedLook) el('look-intro').textContent = 'Pick a look to use this fit.';
    el('placement-tip').textContent = 'Fit saved.';
    fitDialog.close();
    compare(true);
  });
  el('fit-cancel').addEventListener('click', () => fitDialog.close());
  fitDialog.addEventListener('close', () => {
    if (fitDialog.open) return;
    editorActions.close();
    closeMomentEditor();
    pendingStillRemoval = null;
    stopTapSearch();
    newFace = null;
    if (placementTrigger === el('face-paint') && !hasFaceFit()) {
      current.useFacePaint = false;
      syncLayers();
      compare(true);
    }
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
    replaceProfile = false;
    handles.hide();
    fitView.reset();
    fitPhoto.width = fitPhoto.height = 1;
    if (current?.animation) {
      updateGifControls();
      queueDraw();
    }
  });
  el('help-open').addEventListener('click', () => guide.showModal());
  el('help-close').addEventListener('click', () => guide.close());

  const downloads = el('download-options');
  if (window.ClownSave.mobile) el('save-label').textContent = 'Save image';
  el('save').addEventListener('click', () => {
    const video = current?.animation?.kind === 'video';
    if (!current?.animation || video) {
      for (const option of downloads.querySelectorAll('[data-export]')) {
        const videoOption = ['video', 'gif'].includes(option.dataset.export);
        option.hidden = option.dataset.export === 'animate' || videoOption !== video;
      }
      el('export-status').textContent = '';
      downloads.showModal();
      return;
    }
    if (gifJob?.failed) return compare(after);
    if (!gifJob?.blob) return;
    try {
      window.ClownSave.deliver(gifJob.blob, exportName('gif'), el('save'));
    } catch {
      el('save-notice').textContent = 'Couldn’t save that GIF. Please try again.';
    }
  });
  el('download-close').addEventListener('click', () => {
    movieJob?.abort();
    downloads.close();
  });
  downloads.addEventListener('cancel', () => movieJob?.abort());

  function snapshot(source) {
    const copy = document.createElement('canvas');
    copy.width = source.naturalWidth || source.width;
    copy.height = source.naturalHeight || source.height;
    copy.getContext('2d').drawImage(source, 0, 0);
    return copy;
  }

  function exportName(kind) {
    let label = 'Original';
    if (!originalPrint()) {
      label = current.useFacePaint && current.group && facesInView().length > 1 ? 'Group' : styles[current.useBodyArt ? bodyWearer().look : look];
      if (current.useBodyArt) label += current.useFacePaint ? ' Face and Body' : ' Body Art';
    }
    return window.ClownSave.filename(current.isSample ? 'Buster Keaton' : current.name, label, kind);
  }

  async function exportMovie() {
    if (movieJob || current?.animation?.kind !== 'video') return;
    const job = new AbortController();
    movieJob = job;
    const {signal} = job;
    const animation = current.animation;
    const id = loadId;
    const name = exportName('video');
    const status = el('export-status');
    try {
      suspendPreview();
      draw();
      const timeline = animation.movieTimeline();
      const options = renderOptions(signal, timeline);
      el('export-video').disabled = true;
      updateGifControls();
      el('download-close').setAttribute('aria-label', 'Cancel video export');
      status.textContent = 'Preparing MP4…';
      const progress = previewProgress.render(signal, 'Preparing your MP4', percent => {
        const text = 'Preparing MP4 · ' + percent + '%';
        if (status.textContent !== text) status.textContent = text;
      });
      options.onTracking = progress.onTracking;
      await loadAnimationScript('mp4-export.js');
      signal.throwIfAborted();
      const blob = await window.ClownMp4.exportVideo({
        file:animation.file, duration:timeline.duration, frameCount:timeline.frameCount, signal,
        frames:window.ClownGifRender.renderFrames(timeline, options, true),
        onFrame:progress.onFrame,
      });
      if (signal.aborted || id !== loadId || !downloads.open) return;
      downloads.close();
      window.ClownSave.deliver(blob, name, el('save'));
    } catch (error) {
      if (!signal.aborted && id === loadId) {
        (downloads.open ? status : el('save-notice')).textContent = error.message || 'Couldn’t export that MP4. Try again.';
      }
    } finally {
      previewProgress.finish(signal);
      movieJob = null;
      el('export-video').disabled = false;
      el('download-close').setAttribute('aria-label', 'Close downloads');
      updateGifControls();
      if (current?.animation && !gifJob) queueDraw();
    }
  }

  downloads.addEventListener('click', async event => {
    const kind = event.target.closest('button')?.dataset.export;
    if (!kind) return;
    if (kind === 'video') return exportMovie();
    if (kind === 'gif') {
      if (!gifJob?.blob) return;
      downloads.close();
      try { window.ClownSave.deliver(gifJob.blob, exportName('gif'), el('save')); }
      catch { el('save-notice').textContent = 'Couldn’t save that GIF. Try again.'; }
      return;
    }
    downloads.close();
    const id = loadId;
    if (!await portraitReady() || id !== loadId) return;
    const filename = exportName(kind);
    draw();
    try {
      if (kind === 'print') {
        const blob = await new Promise(resolve => print.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('PNG export failed');
        if (id !== loadId || document.querySelector('dialog[open]')) return;
        window.ClownSave.deliver(blob, filename, el('save'));
      } else {
        await window.ClownPrintEffects.open(kind, { source: snapshot(current.source),
          painted: snapshot(photo), frame: snapshot(print), photoRect: { ...printImageRect }, filename });
      }
    } catch {
      el('save-notice').textContent = 'Couldn’t save that image. Please try again.';
    }
  });

  for (const control of document.querySelectorAll('[data-editor-control]')) control.disabled = false;
})();
