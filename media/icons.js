import { svg } from './dom.js';

// Line drawings on a 16 by 16 grid.
const PATHS = {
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
