/** Colors for code in a diff. Each line is read alone, so it is a good guess and not a full parser. */

const MAX_LINE = 1000; // longer lines are usually generated files

const words = (text) => new Set(text.split(' '));
const C_WORDS = words('abstract as async await bool boolean break case catch char class const continue debugger def default defer delete do double elseif echo else enum export extends extension false final finally float fn for foreach from func fun function get go goto if impl implements import in include instanceof int interface internal is late let long match mixin module mut namespace new nil null of operator override package private protected pub public readonly required require_once return sealed self set short static string struct super switch this throw throws trait true try type typeof undefined union unsafe use using val var virtual void when where while with yield');
const HASH_WORDS = words('and as assert async await begin break case class continue def del do done elif else elsif end ensure esac except export false False fi finally for from function global if import in is lambda local module next nil None nonlocal not null or pass raise require rescue return self then true True try unless until when while with yield');
const SQL_WORDS = words('add all alter and as asc begin between by case column commit constraint create cross database default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right rollback select set table then truncate union unique update using values view when where with');

const CONSTANTS = words('true false null undefined nil None True False nullptr NaN Infinity this self super');
const STORAGE = words('const let var val function class interface type enum extends implements static public private protected readonly abstract async def lambda struct trait fn func fun void int float double bool boolean char long short byte final');
export const KINDS = ['comment', 'string', 'regexp', 'number', 'constant', 'declared', 'keyword', 'storage', 'operator', 'tag', 'call', 'name', 'variable'];

const STRING = String.raw`"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?`;
const NUMBER = String.raw`(?<![\w$])(?:0x[\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\w*`;
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const TAG = String.raw`(?<=(?<![\w)\]])<|<\/)[A-Za-z][\w.-]*`;
const OPERATOR = String.raw`=>|->|\.{3}|[=!<>]=+|[-+*%&|^~!?=]+`;
const REGEXP = String.raw`(?<=(?:^|[(,=:\[!&|?{};]|\breturn)\s*)\/(?![*\/])(?:[^\/\\\[]|\\.|\[(?:[^\]\\]|\\.)*\])+\/[a-z]*`;
const DECLARED = String.raw`(?<=\bconst\s+(?:[{\[][^=]*)?)(?!enum\b)${WORD}`;
const IS_FUNCTION = /^\s*=\s*(?:async\s*)?(?:function\b|(?:\([^)]*\)|[\w$]+)\s*=>)/;

// Each group is a kind, and the first one that fits wins. A word is then a keyword, a call or nothing.
const make = ({ isKeyword = () => false, string = STRING, number = NUMBER, operator, ...first }) => ({
  isKeyword, hasKeys: Boolean(first.regexp),
  parts: new RegExp(Object.entries({ ...first, string, number, word: WORD, operator })
    .filter(([, source]) => source).map(([group, source]) => `(?<${group}>${source})`).join('|'), 'gu'),
});
const C_COMMENT = String.raw`\/\/.*|\/\*.*?(?:\*\/|$)|(?<=^\s*)\*(?=[\s\/]|$).*|<!--.*?(?:-->|$)`;
const TICKS = `${STRING}|\`(?:[^\`\\\\]|\\\\.)*\`?`;

const isCWord = (word) => C_WORDS.has(word);
const JS = make({ comment: C_COMMENT, regexp: REGEXP, declared: DECLARED, tag: TAG, string: TICKS, operator: OPERATOR, isKeyword: isCWord });
const C = make({ comment: C_COMMENT, tag: TAG, string: TICKS, operator: OPERATOR, isKeyword: isCWord });
const MARKUP = make({ comment: C_COMMENT, tag: TAG, string: TICKS, isKeyword: isCWord });
const PHP = make({ comment: `${C_COMMENT}|#(?!\\[).*`, variable: String.raw`\$\w+`, tag: TAG, operator: OPERATOR, isKeyword: isCWord });
const HASH = make({ comment: String.raw`(?<=^|\s)#.*`, operator: String.raw`(?<=\s)[-+*/%=<>!|&]=?(?=\s)`, isKeyword: (word) => HASH_WORDS.has(word) });
const KEYS = make({ comment: String.raw`(?<=^|\s)#.*`, tag: String.raw`(?<=^\s*(?:-\s+)?)[\w.\/-]+(?=\s*[:=])`, isKeyword: (word) => ['true', 'false', 'null'].includes(word) });
const JSON_CODE = make({ comment: String.raw`\/\/.*`, name: String.raw`"(?:[^"\\]|\\.)*"(?=\s*:)`, isKeyword: (word) => ['true', 'false', 'null'].includes(word) });
const CSS = make({ comment: String.raw`\/\*.*?(?:\*\/|$)|(?<=^\s*)\/\/.*`, name: String.raw`(?<=^|[\s;{])(?:--)?[\w-]+(?=\s*:\s)`, keyword: String.raw`@[\w-]+`, number: String.raw`#[\da-fA-F]{3,8}\b|(?<![\w-])\d*\.?\d+(?:[a-z]+|%)?` });
const SQL = make({ comment: String.raw`--.*|\/\*.*?(?:\*\/|$)`, isKeyword: (word) => SQL_WORDS.has(word.toLowerCase()) });

const LANGUAGES = [
  [JS, 'js jsx ts tsx mjs cjs mts cts vue svelte astro'], [MARKUP, 'html htm xml svg'],
  [C, 'java kt kts dart go rs swift c h cc cpp hpp cs m mm scala groovy gradle proto graphql gql'],
  [PHP, 'php'], [HASH, 'py rb sh bash zsh fish pl r ex exs tf'], [KEYS, 'yml yaml toml ini env conf properties'],
  [JSON_CODE, 'json jsonc json5 arb'], [CSS, 'css scss sass less'], [SQL, 'sql'],
];
const BY_ENDING = new Map(LANGUAGES.flatMap(([language, endings]) => endings.split(' ').map((ending) => [ending, language])));

function kindOfWord(word, before, after, language) {
  const isProperty = /(?:(?<!\.)\.|->|::)$/.test(before) || (language.hasKeys && after.startsWith(':') && word !== 'default');
  if (!isProperty && language.isKeyword(word)) return CONSTANTS.has(word) ? 'constant' : STORAGE.has(word) ? 'storage' : 'keyword';
  if (after.startsWith('(')) return 'call';
  return language.hasKeys && !isProperty && /^[A-Z][A-Z\d_]+$/.test(word) ? 'declared' : '';
}

/** Split a line into [text, kind]. kind is one of KINDS, or '' for plain text. */
export function colorize(text, path) {
  const language = BY_ENDING.get(path.slice(path.lastIndexOf('.') + 1).toLowerCase());
  if (!language || text.length > MAX_LINE) return [[text, '']];
  const found = [];
  let plainFrom = 0;
  for (const { 0: part, index, groups } of text.matchAll(language.parts)) {
    let kind = Object.keys(groups).find((group) => groups[group] !== undefined);
    const after = text.slice(index + part.length);
    if (kind === 'word') kind = kindOfWord(part, text.slice(0, index), after, language);
    if (kind === 'declared' && IS_FUNCTION.test(after)) kind = 'call';
    if (!kind) continue;
    if (index > plainFrom) found.push([text.slice(plainFrom, index), '']);
    found.push([part, kind]);
    plainFrom = index + part.length;
  }
  if (plainFrom < text.length || !found.length) found.push([text.slice(plainFrom), '']);
  return found;
}
