import { el, svg } from './dom.js';

// Line drawings on a 16 by 16 grid.
const PATHS = {
  compact: 'M2 3.5h12M2 6.5h12M2 9.5h12M2 12.5h12',
  timeline: 'M3 3.5h.01M6 3h8M6 5.5h5M3 10.5h.01M6 10h8M6 12.5h5',
  copy: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM10.3 10.3 14 14',
  close: 'M4 4l8 8M12 4l-8 8',
  warning: 'M8 2.5L14.2 13.2H1.8zM8 6.6v3M8 11.3v.2',
  up: 'M8 13V3.5M4 7.5l4-4 4 4',
  down: 'M8 3v9.5M4 8.5l4 4 4-4',
  chevron: 'M6 4l4 4-4 4',
  tag: 'M2.5 2.5h5l6 6-5 5-6-6zM5.3 5.3h.01',
  check: 'M3 8.5l3.5 3.5L13 4.5',
  list: 'M2 3.5h12M2 8h12M2 12.5h12',
  tree: 'M2 3h12M6 6.5h8M6 10h8M2 13.5h12',
  fetch: 'M13 8a5 5 0 0 1-9 3M3 8a5 5 0 0 1 9-3M12 2v3H9M4 14v-3h3',
  pull: 'M8 2v8M4.5 7 8 10.5 11.5 7M3 13.5h10',
  push: 'M8 11V3M4.5 6 8 2.5 11.5 6M3 13.5h10',
  branch: 'M5 5.5v5M5 9c0-2 6-1 6-3.5M6.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM6.5 12a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM12.5 4a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
  hideMerges: 'M4 2.5v11M12 2.5V5c0 3-8 2-8 5M2 14 14 2',
  repos: 'M2 4.5h6M11 4.5h3M2 11.5h3M8 11.5h6M11 4.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0ZM8 11.5a1.5 1.5 0 1 1-3 0 1.5 1.5 0 0 1 3 0Z',
};

export const icon = (name) => svg('svg', { viewBox: '0 0 16 16', width: 16, height: 16, class: 'icon-drawing', 'aria-hidden': 'true' },
  svg('path', { d: PATHS[name] }));

/** The rounded box around a search input. extra: what belongs to the search, after the input. */
export const searchField = (input, ...extra) => el('div', { class: 'search-field' }, icon('search'), input, ...extra);
