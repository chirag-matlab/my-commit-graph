import { readFileSync } from 'node:fs';

/** media/ holds browser modules without a package of their own, so load one from its text. */
export const loadPage = (name) => import(`data:text/javascript,${encodeURIComponent(readFileSync(new URL(`../media/${name}`, import.meta.url), 'utf8'))}`);
