(() => {
  'use strict';

  const focusable = 'button:not([disabled]), [tabindex]:not([tabindex="-1"])';

  window.ClownEditorActions = function (menu) {
    const home = menu.parentElement;
    let active, hold, heldPointer;

    function focus(target) {
      if (!target?.isConnected || !target.matches(focusable) || !target.getClientRects().length) return false;
      target.focus({preventScroll:true});
      return document.activeElement === target;
    }

    function close(restoreFocus = false) {
      if (!active) return;
      const {anchor,previous,fallback} = active;
      active = null;
      if (anchor?.getAttribute('aria-haspopup') === 'menu') anchor.setAttribute('aria-expanded','false');
      if (typeof menu.hidePopover === 'function') menu.hidePopover();
      menu.hidden = true;
      menu.replaceChildren();
      if (menu.parentElement !== home) home.append(menu);
      if (restoreFocus) focus(anchor) || focus(previous) || focus(fallback);
    }

    function open(config, {anchor,x,y} = {}) {
      if (!config?.items?.length) return false;
      if (active?.anchor === anchor && anchor && !Number.isFinite(x) && anchor.getAttribute('aria-haspopup') === 'menu') {
        close(true);
        return true;
      }
      const previous = document.activeElement;
      close();
      config.beforeOpen?.();
      active = {anchor,previous,fallback:config.focus};
      if (anchor?.getAttribute('aria-haspopup') === 'menu') anchor.setAttribute('aria-expanded','true');
      const dialog = anchor?.closest('dialog[open]') || config.focus?.closest('dialog[open]');
      if (dialog) dialog.append(menu);
      menu.setAttribute('aria-label',config.label || 'Editor actions');
      const buttons = config.items.map(item => {
        const button = document.createElement('button');
        button.type = 'button';
        if (item.id) button.id = item.id;
        button.className = 'editor-action' + (item.danger ? ' danger' : '');
        button.setAttribute('role',typeof item.checked === 'boolean' ? 'menuitemcheckbox' : 'menuitem');
        if (typeof item.checked === 'boolean') button.setAttribute('aria-checked',String(item.checked));
        button.tabIndex = -1;
        button.disabled = Boolean(item.disabled);
        button.textContent = item.label;
        button.addEventListener('click',() => {
          close(true);
          item.action();
          if (document.activeElement === document.body) focus(config.focus);
        });
        return button;
      });
      menu.replaceChildren(...buttons);
      menu.hidden = false;
      // A popover remains reachable when it is inside the active modal.
      if (typeof menu.showPopover === 'function') menu.showPopover();
      const bounds = anchor?.getBoundingClientRect();
      const viewport = window.visualViewport;
      const left = (viewport?.offsetLeft ?? 0)+8, top = (viewport?.offsetTop ?? 0)+8;
      const right = left+(viewport?.width ?? document.documentElement.clientWidth)-16;
      const bottom = top+(viewport?.height ?? document.documentElement.clientHeight)-16;
      const width = menu.offsetWidth, height = menu.offsetHeight;
      menu.style.left = Math.max(left,Math.min(x ?? bounds?.left ?? left,right-width))+'px';
      menu.style.top = Math.max(top,Math.min(y ?? bounds?.bottom ?? top,bottom-height))+'px';
      (buttons.find(button=>!button.disabled) || menu).focus({preventScroll:true});
      return true;
    }

    menu.addEventListener('keydown',event => {
      if (event.key === 'Tab') return close(true);
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        return;
      }
      if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const items = [...menu.querySelectorAll('button:not([disabled])')];
      if (!items.length) return;
      const i = items.indexOf(document.activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length-1 :
        (i+(event.key === 'ArrowDown' ? 1 : -1)+items.length)%items.length;
      items[next].focus({preventScroll:true});
    });

    function cancelHold() {
      if (!hold) return;
      clearTimeout(hold.timer);
      hold = null;
    }

    function openHold() {
      const touch = hold;
      cancelHold();
      if (!touch?.target.isConnected) return;
      heldPointer = {id:touch.id};
      open(touch.config,{anchor:touch.anchor,x:touch.x,y:touch.y});
    }

    document.addEventListener('pointerdown',event => {
      if (hold && event.pointerId !== hold.id) cancelHold();
      if (heldPointer?.released) heldPointer = null;
      if (active && !menu.contains(event.target) && !active.anchor?.contains(event.target)) close();
    },true);

    document.addEventListener('pointermove',event => {
      if (heldPointer?.id === event.pointerId && !heldPointer.released) {
        // Preserve pointerup so the editor can release capture and end its drag.
        event.preventDefault();
        event.stopImmediatePropagation();
      } else if (hold?.id === event.pointerId && Math.hypot(event.clientX-hold.x,event.clientY-hold.y)>9) {
        cancelHold();
      }
    },true);

    for (const type of ['pointerup','pointercancel']) {
      document.addEventListener(type,event => {
        if (hold?.id === event.pointerId) cancelHold();
        if (heldPointer?.id === event.pointerId) {
          heldPointer.released = {x:event.clientX,y:event.clientY,time:performance.now()};
        }
      },true);
    }

    document.addEventListener('click',event => {
      const release = heldPointer?.released;
      if (!release || performance.now()-release.time>800) return;
      const samePointer = event.pointerId === heldPointer.id;
      const samePoint = event.detail>0 && Math.hypot(event.clientX-release.x,event.clientY-release.y)<18;
      if (!samePointer && !samePoint) return;
      heldPointer = null;
      event.preventDefault();
      event.stopImmediatePropagation();
    },true);

    document.addEventListener('scroll',event => {
      cancelHold();
      if (active && !menu.contains(event.target)) close();
    },true);
    document.addEventListener('close',event => {
      if (event.target.localName === 'dialog' && event.target.contains(menu)) close();
    },true);
    window.addEventListener('resize',() => close(true));

    function attach(surface,getConfig) {
      function anchorFor(target) {
        return target.closest('button,[tabindex]') || surface;
      }

      surface.addEventListener('contextmenu',event => {
        const config = getConfig(event.target,event);
        if (!config?.items?.length) return;
        event.preventDefault();
        event.stopPropagation();
        if (heldPointer && active) return;
        if (hold) openHold();
        else if (event.pointerType !== 'touch' && !event.sourceCapabilities?.firesTouchEvents) {
          open(config,{anchor:anchorFor(event.target),x:event.clientX,y:event.clientY});
        }
      });

      surface.addEventListener('pointerdown',event => {
        if (event.pointerType !== 'touch' || !event.isPrimary || heldPointer && !heldPointer.released) return;
        const config = getConfig(event.target,event);
        if (!config?.items?.length) return;
        cancelHold();
        hold = {id:event.pointerId,x:event.clientX,y:event.clientY,anchor:anchorFor(event.target),
          target:event.target,config,timer:setTimeout(openHold,480)};
      },true);

      surface.addEventListener('keydown',event => {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        if (open(getConfig(event.target,event),{anchor:anchorFor(event.target)})) {
          event.preventDefault();
          event.stopPropagation();
        }
      });
    }

    return {attach,open,close};
  };
})();
