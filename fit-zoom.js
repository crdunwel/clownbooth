(() => {
  'use strict';

  const limit = (value, min, max) => Math.min(max, Math.max(min, value));
  const maxZoom = 4;

  window.ClownFitZoom = function (surface, content, cancelHandleDrag) {
    const controls = document.getElementById('zoom-controls');
    const larger = document.getElementById('zoom-in');
    const smaller = document.getElementById('zoom-out');
    const restore = document.getElementById('zoom-reset');
    const readout = document.getElementById('zoom-value');
    const pointers = new Map();
    let scale = 1, left = 0, top = 0;
    let gesture = null;
    let suppressClick = false;
    let nativePinch = null, hover = null;
    let lastWheel = -Infinity, lastNative = -Infinity, lastTouchPinch = -Infinity;

    // Offsets are fractions of the viewport. Resizing it keeps the same
    // portion of the photo in view, and never exposes space beyond its edges.
    function view(zoom, x, y) {
      scale = limit(zoom, 1, maxZoom);
      left = limit(x, 1 - scale, 0);
      top = limit(y, 1 - scale, 0);
      content.style.transform = 'translate(' + left * 100 + '%, ' + top * 100 + '%) scale(' + scale + ')';
      content.style.setProperty('--fit-marker-scale', 1 / scale);
      surface.classList.toggle('zoomed', scale > 1);
      smaller.disabled = restore.disabled = scale === 1;
      larger.disabled = scale === maxZoom;
      readout.value = Math.round(scale * 100) + '%';
    }

    function frameFace(anchors, width, height) {
      const points = Object.values(anchors);
      const eyes = Math.hypot(anchors.rightEye.x - anchors.leftEye.x, anchors.rightEye.y - anchors.leftEye.y);
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      const leftEdge = Math.min(...xs) - eyes, rightEdge = Math.max(...xs) + eyes;
      const topEdge = Math.min(...ys) - 1.2 * eyes, bottomEdge = Math.max(...ys) + 0.8 * eyes;
      const zoom = limit(Math.min(width / (rightEdge - leftEdge), height / (bottomEdge - topEdge)), 1, 3);
      view(zoom, 0.5 - zoom * (leftEdge + rightEdge) / (2 * width),
        0.5 - zoom * (topEdge + bottomEdge) / (2 * height));
    }

    function relative(x, y) {
      const bounds = surface.getBoundingClientRect();
      return { x: (x - bounds.left) / bounds.width, y: (y - bounds.top) / bounds.height };
    }

    function zoomAt(amount, center) {
      const next = limit(scale * amount, 1, maxZoom);
      view(next, center.x - (center.x - left) * next / scale, center.y - (center.y - top) * next / scale);
    }

    function trackpadCenter(event) {
      const bounds = surface.getBoundingClientRect();
      const point = { x: event.clientX ?? event.pageX - window.scrollX, y: event.clientY ?? event.pageY - window.scrollY };
      for (const candidate of [point, hover]) {
        if (candidate && candidate.x >= bounds.left && candidate.x <= bounds.right &&
            candidate.y >= bounds.top && candidate.y <= bounds.bottom) {
          return relative(candidate.x, candidate.y);
        }
      }
      return { x: 0.5, y: 0.5 };
    }

    function reveal(x, y) {
      if (scale === 1) return;
      const dx = x * scale + left, dy = y * scale + top;
      view(scale, left + limit(dx, 0.08, 0.92) - dx, top + limit(dy, 0.08, 0.92) - dy);
    }

    function pair() {
      const [a, b] = pointers.values();
      return {
        center: relative((a.x + b.x) / 2, (a.y + b.y) / 2),
        span: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
      };
    }

    function beginPinch() {
      nativePinch = null;
      lastTouchPinch = performance.now();
      const { center, span } = pair();
      gesture = { pinch: true, span, scale, x: (center.x - left) / scale, y: (center.y - top) / scale };
    }

    function beginPan(point) {
      gesture = { x: point.x, y: point.y, left, top, moved: false };
    }

    surface.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointers.has(event.pointerId)) return;
      nativePinch = null;
      const point = { x: event.clientX, y: event.clientY };
      pointers.set(event.pointerId, point);
      if (pointers.size === 1) {
        suppressClick = false;
        if (event.target.closest('.drag-point')) return;
        beginPan(point);
        // Keep a simple tap targeted at its canvas for placement or rotation.
        event.target.setPointerCapture(event.pointerId);
        return;
      }
      suppressClick = true;
      cancelHandleDrag();
      for (const id of pointers.keys()) surface.setPointerCapture(id);
      beginPinch();
      event.preventDefault();
      event.stopPropagation();
    }, true);

    surface.addEventListener('pointermove', event => {
      if (event.pointerType === 'mouse') hover = { x: event.clientX, y: event.clientY };
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (!gesture) return; // A single pointer on a handle belongs to its drag controller.
      if (gesture.pinch) {
        lastTouchPinch = performance.now();
        const { center, span } = pair();
        const next = limit(gesture.scale * span / gesture.span, 1, maxZoom);
        view(next, center.x - gesture.x * next, center.y - gesture.y * next);
      } else {
        const dx = event.clientX - gesture.x, dy = event.clientY - gesture.y;
        if (!gesture.moved && Math.hypot(dx, dy) < 6) return;
        gesture.moved = true;
        suppressClick = true;
        const bounds = surface.getBoundingClientRect();
        view(scale, gesture.left + dx / bounds.width, gesture.top + dy / bounds.height);
      }
      surface.classList.toggle('panning', scale > 1);
      event.preventDefault();
      event.stopPropagation();
    }, true);

    function end(event) {
      if (!pointers.delete(event.pointerId)) return;
      if (gesture?.pinch) lastTouchPinch = performance.now();
      if (event.type === 'pointercancel') suppressClick = true;
      if (pointers.size >= 2) beginPinch();
      else if (pointers.size) beginPan(pointers.values().next().value);
      else {
        gesture = null;
        surface.classList.remove('panning');
      }
    }
    surface.addEventListener('pointerup', end, true);
    surface.addEventListener('pointercancel', end, true);
    surface.addEventListener('click', event => {
      if (suppressClick && event.detail !== 0) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    }, true);

    // Trackpads report a pinch as Ctrl+wheel or as WebKit GestureEvents. If
    // a browser reports both, the first stream owns the gesture and its tail.
    surface.addEventListener('wheel', event => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const now = performance.now();
      if (pointers.size || nativePinch || now - Math.max(lastNative, lastTouchPinch) < 120) return;
      lastWheel = now;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
      zoomAt(Math.exp(-event.deltaY * unit / 100), trackpadCenter(event));
    }, { passive: false });
    surface.addEventListener('gesturestart', event => {
      event.preventDefault();
      const now = performance.now();
      if (pointers.size || now - Math.max(lastWheel, lastTouchPinch) < 120) return;
      const center = trackpadCenter(event);
      nativePinch = { scale, x: (center.x - left) / scale, y: (center.y - top) / scale };
    }, { passive: false });
    surface.addEventListener('gesturechange', event => {
      event.preventDefault();
      if (!nativePinch || !Number.isFinite(event.scale)) return;
      const center = trackpadCenter(event);
      const next = limit(nativePinch.scale * event.scale, 1, maxZoom);
      view(next, center.x - nativePinch.x * next, center.y - nativePinch.y * next);
    }, { passive: false });
    surface.addEventListener('gestureend', event => {
      event.preventDefault();
      if (nativePinch) lastNative = performance.now();
      nativePinch = null;
    }, { passive: false });

    function reset() {
      for (const id of pointers.keys()) {
        if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
      }
      pointers.clear();
      gesture = null;
      nativePinch = hover = null;
      lastWheel = lastNative = lastTouchPinch = -Infinity;
      suppressClick = false;
      surface.classList.remove('panning');
      view(1, 0, 0);
    }
    larger.addEventListener('click', () => zoomAt(1.5, { x: 0.5, y: 0.5 }));
    smaller.addEventListener('click', () => zoomAt(1 / 1.5, { x: 0.5, y: 0.5 }));
    restore.addEventListener('click', reset);
    controls.addEventListener('keydown', event => {
      const steps = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] };
      if (scale === 1 || !Object.hasOwn(steps, event.key)) return;
      event.preventDefault();
      const [dx, dy] = steps[event.key];
      view(scale, left + dx * 0.16, top + dy * 0.16);
    });
    surface.addEventListener('focusin', event => {
      if (event.target.matches('.drag-point:focus-visible')) {
        reveal(parseFloat(event.target.style.left) / 100, parseFloat(event.target.style.top) / 100);
      }
    });
    return { reset, reveal, frameFace };
  };
})();
