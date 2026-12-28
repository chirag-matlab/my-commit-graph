/** What the tooltip of an element says. See tooltip.js. */
export const tips = new WeakMap();

/** Create an element. Text is always set as text, never as HTML. */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'tip') tips.set(node, value);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false));
  return node;
}

export function svg(tag, attributes = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

const UNITS = [['year', 31536000], ['month', 2592000], ['week', 604800], ['day', 86400], ['hour', 3600], ['minute', 60]];
const relative = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

export function ago(seconds) {
  const age = Date.now() / 1000 - seconds;
  const unit = UNITS.find(([, size]) => age >= size);
  return unit ? relative.format(-Math.floor(age / unit[1]), unit[0]) : 'just now';
}

export const shortSha = (sha) => sha.slice(0, 8);
const longDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
/** A rebase or cherry-pick keeps the day the work was written. Say it when that is another day. */
export function writtenOn(written, added) {
  const [day, addedDay] = [written, added].map((seconds) => longDay.format(seconds * 1000));
  return day === addedDay ? '' : `Written ${day}`;
}
export const fullDate = (seconds) => new Date(seconds * 1000).toLocaleString();

export function avatar(name) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => [...word][0].toUpperCase()).join('');
  const hue = [...name].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 360, 7);
  const node = el('span', { class: 'avatar', 'aria-hidden': 'true' }, initials);
  node.style.setProperty('--hue', hue);
  return node;
}
