// A ten-line element builder. The page is small enough not to need a framework.

const SVG = 'http://www.w3.org/2000/svg';
const SVG_TAGS = new Set(['svg', 'polygon', 'line', 'path', 'g', 'rect', 'circle', 'title']);

export function h(tag, props, ...children) {
  const el = SVG_TAGS.has(tag) ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key === 'class') el.setAttribute('class', value);
    else if (key === 'style') el.style.cssText = value; // style attributes are blocked by the page's own security policy
    else if (key === 'value') el.value = value;
    else if (key === 'checked') el.checked = Boolean(value);
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

/** Replace the content of a container without losing the field the user is typing in. */
export function mount(container, ...children) {
  const active = document.activeElement;
  const key = active && container.contains(active) ? active.getAttribute('data-key') : null;
  const range = key && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
  const typed = key && 'value' in active ? active.value : null;
  container.replaceChildren(...children.flat(3).filter(Boolean));
  if (!key) return;
  const again = container.querySelector(`[data-key="${CSS.escape(key)}"]`);
  if (!again) return;
  if (typed !== null && again.type === 'search') again.value = typed;
  again.focus({ preventScroll: true });
  if (range) { try { again.setSelectionRange(...range); } catch { /* number fields have no selection */ } }
}
