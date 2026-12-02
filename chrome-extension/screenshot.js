const MAX_SIDE = 15_000;
const MAX_PIXELS = 18_000_000;
const MAX_TILES = 160;
const OVERLAP = 32;

// Chrome injects a copy into the tab's isolated world. Keep its state and helpers here.
export async function scrollPage(command, id, position) {
  const key = '__applicationTrackerScreenshot';
  if (command === 'prepare') {
    if (globalThis[key]) throw new Error('Another screenshot is in progress in this tab.');
    const root = document.scrollingElement;
    if (!root) throw new Error('The page has no scrolling element.');
    const width = window.innerWidth;
    const height = window.innerHeight;
    const elements = [...document.querySelectorAll('*')].map(element => ({
      element,
      style: getComputedStyle(element),
    }));
    let scroller = root;
    if (root.scrollHeight - root.clientHeight < height / 4) {
      let largest = 0;
      for (const { element, style } of elements) {
        if (element === root || element === document.body || !(element instanceof HTMLElement)
          || !/^(auto|scroll|overlay)$/.test(style.overflowY)
          || element.scrollHeight - element.clientHeight < 2
          || element.clientWidth < width / 4 || element.clientHeight < height / 2) continue;
        const rect = element.getBoundingClientRect();
        if (rect.top < -1 || rect.bottom > height + 1 || rect.left < -1 || rect.right > width + 1) continue;
        const area = element.clientWidth * element.clientHeight;
        if (area > largest) {
          largest = area;
          scroller = element;
        }
      }
    }
    const changes = [];
    const fixed = [];
    globalThis[key] = {
      id, scroller, root, changes, fixed,
      originalX: scroller.scrollLeft, originalY: scroller.scrollTop,
    };
    function override(element, name, value) {
      changes.push([element, name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name), value]);
      element.style.setProperty(name, value, 'important');
    }
    for (const node of new Set([root, scroller])) {
      override(node, 'scroll-behavior', 'auto');
      override(node, 'scroll-snap-type', 'none');
      override(node, 'scrollbar-width', 'none');
    }
    for (const { element, style } of elements) {
      if (!element.style || element.contains(scroller)) continue;
      if (style.position === 'sticky') {
        override(element, 'position', 'relative');
        for (const side of ['top', 'right', 'bottom', 'left']) override(element, side, 'auto');
      } else if (style.position === 'fixed') {
        fixed.push(element);
      }
    }
  }

  const state = globalThis[key];
  if (!state || state.id !== id) return;
  const { scroller, root } = state;
  if (command === 'restore') {
    try {
      scroller.scrollTo({ left: state.originalX, top: state.originalY, behavior: 'instant' });
    } finally {
      for (const [element, name, original, priority, applied] of state.changes.reverse()) {
        if (element.style.getPropertyValue(name) !== applied || element.style.getPropertyPriority(name) !== 'important') continue;
        if (original) element.style.setProperty(name, original, priority);
        else element.style.removeProperty(name);
      }
      delete globalThis[key];
    }
    return;
  }
  if (command === 'position') {
    if (position.hideFixed) {
      for (const element of state.fixed.splice(0)) {
        state.changes.push([element, 'visibility', element.style.getPropertyValue('visibility'),
          element.style.getPropertyPriority('visibility'), 'hidden']);
        element.style.setProperty('visibility', 'hidden', 'important');
      }
    }
    scroller.scrollTo({ left: position.x, top: position.y, behavior: 'instant' });
  }

  // Give layout, scroll handlers and the compositor time to paint the new position.
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const rect = scroller.getBoundingClientRect();
  const width = window.innerWidth;
  const height = window.innerHeight;
  const bounds = scroller === root
    ? { left: 0, top: 0, width: Math.min(width, root.clientWidth), height: Math.min(height, root.clientHeight) }
    : {
      left: Math.max(0, rect.left + scroller.clientLeft),
      top: Math.max(0, rect.top + scroller.clientTop),
      width: Math.min(scroller.clientWidth, width - Math.max(0, rect.left + scroller.clientLeft)),
      height: Math.min(scroller.clientHeight, height - Math.max(0, rect.top + scroller.clientTop)),
    };
  return {
    bounds, viewportWidth: width, viewportHeight: height, pixelRatio: window.devicePixelRatio || 1,
    x: scroller.scrollLeft, y: scroller.scrollTop,
    contentWidth: scroller.scrollWidth, contentHeight: scroller.scrollHeight,
  };
}

export async function captureFullPage(positionPage, captureViewport) {
  const page = await positionPage('prepare');
  if (!page) throw new Error('The page is unavailable for scrolling.');
  // A scroll can load content and change the layout. Retry once using the new dimensions.
  for (let attempt = 0; attempt < 2; attempt++) {
    const start = await positionPage('position', { x: 0, y: 0, hideFixed: false });
    const image = await stitch(start, positionPage, captureViewport);
    if (image) return image;
  }
  throw new Error('The page changed size while capturing.');
}

async function stitch(start, positionPage, captureViewport) {
  const { contentWidth: width, contentHeight: height, pixelRatio } = start;
  if (width <= 0 || height <= 0 || start.bounds.width <= OVERLAP || start.bounds.height <= OVERLAP) {
    throw new Error('The page does not have a usable screenshot area.');
  }
  const scale = Math.min(pixelRatio, MAX_SIDE / Math.max(width, height), Math.sqrt(MAX_PIXELS / (width * height)));
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Chrome could not allocate the screenshot canvas.');

  let previous;
  let count = 0;
  for (let top = 0; top < height;) {
    let rowBottom;
    for (let left = 0; left < width;) {
      if (++count > MAX_TILES) throw new Error('The page is too large to capture in one image.');
      const tile = left === 0 && top === 0 ? start : await positionPage('position', {
        x: Math.max(0, Math.floor(left - OVERLAP)), y: Math.max(0, Math.floor(top - OVERLAP)), hideFixed: true,
      });
      if (!tile) throw new Error('The tab changed while capturing.');
      if (tile.contentWidth !== width || tile.contentHeight !== height) return undefined;
      const right = Math.min(width, tile.x + tile.bounds.width);
      const bottom = Math.min(height, tile.y + tile.bounds.height);
      if (tile.x > left || tile.y > top || right <= left || bottom <= top || (rowBottom !== undefined && rowBottom !== bottom)) {
        throw new Error('Chrome could not scroll to every part of the page.');
      }
      let data = await captureViewport();
      if (data === previous?.data && previous.hasContent) {
        // A capture may still be from the preceding compositor frame.
        await positionPage('settle');
        data = await captureViewport();
        if (data === previous.data) throw new Error('Chrome returned the same screenshot after scrolling.');
      }
      const bitmap = await createImageBitmap(new Blob([Uint8Array.fromBase64(data)], { type: 'image/jpeg' }));
      try {
        const scaleX = bitmap.width / tile.viewportWidth;
        const scaleY = bitmap.height / tile.viewportHeight;
        const outLeft = Math.round(left * scale);
        const outTop = Math.round(top * scale);
        context.drawImage(bitmap,
          (tile.bounds.left + left - tile.x) * scaleX, (tile.bounds.top + top - tile.y) * scaleY,
          (right - left) * scaleX, (bottom - top) * scaleY,
          outLeft, outTop, Math.round(right * scale) - outLeft, Math.round(bottom * scale) - outTop);
        previous = { data, hasContent: hasImageDetail(bitmap) };
      } finally {
        bitmap.close();
      }
      left = right;
      rowBottom = bottom;
    }
    top = rowBottom;
  }
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  return new Uint8Array(await blob.arrayBuffer()).toBase64();
}

function hasImageDetail(bitmap) {
  const sample = new OffscreenCanvas(16, 16).getContext('2d');
  sample.drawImage(bitmap, 0, 0, 16, 16);
  const { data } = sample.getImageData(0, 0, 16, 16);
  for (let index = 4; index < data.length; index += 4) {
    if (Math.abs(data[index] - data[0]) + Math.abs(data[index + 1] - data[1])
      + Math.abs(data[index + 2] - data[2]) > 24) return true;
  }
  return false;
}
