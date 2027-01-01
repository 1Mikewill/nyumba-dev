// Runs inside the page (page.evaluate): every piece of visible text whose
// contrast with what is behind it is under WCAG AA, 4.5:1 or 3:1 for large
// text. Text over a photo or video is skipped; a gradient is judged by its
// worst colour.
export function lowContrastText() {
  const parse = c => {
    const srgb = c.match(/color\(srgb ([^)]+)\)/); // what color-mix() computes to
    if (srgb) { const [r, g, b, a = 1] = srgb[1].split(/[ /]+/).map(Number); return [r * 255, g * 255, b * 255, a]; }
    const rgb = c.match(/rgba?\(([^)]+)\)/);
    if (!rgb) return [0, 0, 0, 0];
    const [r, g, b, a = 1] = rgb[1].split(/[ ,/]+/).map(Number);
    return [r, g, b, a];
  };
  const over = (top, under) => {
    const a = top[3] + under[3] * (1 - top[3]);
    return a ? [0, 1, 2].map(i => (top[i] * top[3] + under[i] * under[3] * (1 - top[3])) / a).concat(a) : [0, 0, 0, 0];
  };
  const luminance = c => {
    const [r, g, b] = c.slice(0, 3).map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

  // What could be behind the element's middle, or null for a picture.
  const behind = el => {
    const box = el.getBoundingClientRect();
    const stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    let layers = stack.slice(stack.indexOf(el));
    if (!stack.includes(el)) { layers = []; for (let e = el; e; e = e.parentElement) layers.push(e); }
    let found = [[0, 0, 0, 0]];
    for (const e of layers) {
      const { backgroundImage, backgroundColor } = getComputedStyle(e);
      if (['IMG', 'VIDEO', 'CANVAS', 'IFRAME'].includes(e.tagName) || backgroundImage.includes('url(')) return null;
      const stops = backgroundImage.includes('gradient') ? backgroundImage.match(/(?:rgba?|color)\([^)]+\)/g).map(parse) : [[0, 0, 0, 0]];
      found = found.flatMap(f => stops.map(s => over(over(f, s), parse(backgroundColor)))).slice(0, 12);
      if (found.every(f => f[3] > 0.99)) break;
    }
    return found.map(f => over(f, [255, 255, 255, 1]));
  };

  const low = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  while (walker.nextNode()) {
    const el = walker.currentNode.parentElement;
    if (seen.has(el) || !/[\p{L}\p{N}✓✕]/u.test(walker.currentNode.nodeValue)) continue;
    seen.add(el);
    const style = getComputedStyle(el);
    if (!el.getClientRects().length || style.visibility !== 'visible' || el.closest('[disabled], script, style, option')) continue;
    let opacity = 1;
    for (let e = el; e; e = e.parentElement) opacity *= Number(getComputedStyle(e).opacity);
    if (opacity < 0.05) continue;
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const grounds = behind(el);
    if (!grounds) continue;
    const ink = parse(style.color); ink[3] *= opacity;
    const size = parseFloat(style.fontSize);
    const need = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const worst = Math.min(...grounds.map(g => ratio(over(ink, g), g)));
    if (worst < need - 0.01) low.push(`${worst.toFixed(2)}:1 "${walker.currentNode.nodeValue.trim().slice(0, 40)}" ${el.tagName.toLowerCase()}#${el.id}.${el.className}`);
  }
  return low;
}
