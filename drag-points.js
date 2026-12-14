(() => {
  'use strict';

  const names = {
    leftEye: 'Left eye',
    rightEye: 'Right eye',
    nose: 'Nose tip',
    mouth: 'Mouth center',
  };
  const arrows = {
    ArrowLeft: [-1, 0], ArrowRight: [1, 0],
    ArrowUp: [0, -1], ArrowDown: [0, 1],
  };
  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

  window.ClownDragPoints = function (marksElement, imageCanvas, onMove) {
    let points = {};
    let initial = {};
    let width = 0;
    let height = 0;
    let keepEyeOrder = true;
    let drag = null;
    const buttons = new Map();

    function position(button, point) {
      // Cropped profiles can legitimately have reference points outside the photo.
      // Pin their handles to the border without moving the fit underneath.
      button.style.left = clamp(100 * point.x / width, 0, 100) + '%';
      button.style.top = clamp(100 * point.y / height, 0, 100) + '%';
    }

    function move(feature, x, y) {
      const gap = Math.min(1, width);
      const bothEyesVisible = !buttons.get('leftEye')?.hidden && !buttons.get('rightEye')?.hidden;
      const min = keepEyeOrder && bothEyesVisible && feature === 'rightEye' ? Math.min(width, points.leftEye.x + gap) : 0;
      const max = keepEyeOrder && bothEyesVisible && feature === 'leftEye' ? Math.max(0, points.rightEye.x - gap) : width;
      const start = initial[feature];
      const point = {
        x: clamp(x, start.x < 0 ? start.x : min, start.x > width ? start.x : max),
        y: clamp(y, Math.min(0, start.y), Math.max(height, start.y))
      };
      if (point.x === points[feature].x && point.y === points[feature].y) return;
      points[feature] = point;
      position(buttons.get(feature), point);
      onMove(feature, { ...point });
    }

    function release() {
      if (!drag) return;
      const { button, id } = drag;
      drag = null;
      button.classList.remove('is-dragging');
      if (button.hasPointerCapture(id)) button.releasePointerCapture(id);
    }

    function hide() {
      release();
      marksElement.hidden = true;
      marksElement.replaceChildren();
      buttons.clear();
      points = {};
      initial = {};
    }

    function show(anchors, imageWidth, imageHeight, lockEyeOrder = true, face = null) {
      hide();
      width = imageWidth;
      height = imageHeight;
      keepEyeOrder = lockEyeOrder;
      initial = anchors;
      for (const [feature, label] of Object.entries(names)) {
        points[feature] = { ...anchors[feature] };
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'drag-point';
        button.dataset.feature = feature;
        const estimated = face?.profile && face[feature + 'Opacity'] === 0;
        const description = estimated ? label + ' (estimated)' : label;
        button.classList.toggle('estimated', Boolean(estimated));
        button.dataset.label = description;
        button.setAttribute('aria-label', 'Move ' + description.toLowerCase());
        button.setAttribute('aria-describedby', 'drag-instructions');
        button.setAttribute('aria-keyshortcuts', 'Shift+F10');
        position(button, points[feature]);
        buttons.set(feature, button);
        marksElement.append(button);
      }
      marksElement.hidden = false;
    }

    function imagePosition(event) {
      const bounds = imageCanvas.getBoundingClientRect();
      return {
        x: (event.clientX - bounds.left) * width / bounds.width,
        y: (event.clientY - bounds.top) * height / bounds.height,
      };
    }

    function nearestHit(event, hit) {
      // Overlapping touch targets can occur on a small face. Prefer the
      // nearest visible marker to the browser's paint-order choice.
      let nearest = hit;
      let distance = Infinity;
      for (const button of buttons.values()) {
        if (button.hidden) continue;
        const box = button.getBoundingClientRect();
        if (event.clientX < box.left || event.clientX > box.right ||
            event.clientY < box.top || event.clientY > box.bottom) continue;
        const d = Math.hypot(event.clientX - box.left - box.width / 2,
          event.clientY - box.top - box.height / 2);
        if (d < distance || (d === distance && button === hit)) {
          distance = d;
          nearest = button;
        }
      }
      return nearest;
    }

    marksElement.addEventListener('pointerdown', event => {
      const hit = event.target.closest('.drag-point');
      if (!hit || drag || event.button !== 0 || !event.isPrimary) return;
      event.preventDefault();
      event.stopPropagation();
      const button = nearestHit(event, hit);
      const feature = button.dataset.feature;
      const start = imagePosition(event);
      drag = {
        id: event.pointerId, button, feature,
        origin: points[feature],
        touchOrigin: event.pointerType === 'touch' ? {x:event.clientX,y:event.clientY} : null,
        dx: points[feature].x - start.x, dy: points[feature].y - start.y,
      };
      button.focus({ preventScroll: true });
      button.classList.add('is-dragging');
      button.setPointerCapture(event.pointerId);
    });

    function follow(event) {
      if (!drag || event.pointerId !== drag.id) return;
      if (drag.touchOrigin) {
        if (Math.hypot(event.clientX-drag.touchOrigin.x,event.clientY-drag.touchOrigin.y)<=9) return;
        drag.touchOrigin = null;
      }
      const point = imagePosition(event);
      move(drag.feature, point.x + drag.dx, point.y + drag.dy);
    }
    marksElement.addEventListener('pointermove', follow);
    marksElement.addEventListener('pointerup', event => {
      if (!drag || event.pointerId !== drag.id) return;
      follow(event);
      release();
    });
    for (const type of ['pointercancel', 'lostpointercapture']) {
      marksElement.addEventListener(type, event => {
        if (drag && drag.id === event.pointerId && event.target === drag.button) release();
      });
    }
    marksElement.addEventListener('click', event => {
      if (event.target.closest('.drag-point')) event.stopPropagation();
    });
    marksElement.addEventListener('keydown', event => {
      const feature = event.target.dataset.feature;
      if (!feature) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (!Object.hasOwn(arrows, event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const [dx, dy] = arrows[event.key];
      const step = Math.max(1, Math.min(width, height) / 500) * (event.shiftKey ? 8 : 1);
      move(feature, points[feature].x + dx * step, points[feature].y + dy * step);
    });

    function cancelDrag() {
      if (!drag) return;
      const { feature, origin } = drag;
      release();
      move(feature, origin.x, origin.y);
    }

    return { show, hide, cancelDrag };
  };
})();
