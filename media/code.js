/** Colors for code in a diff. Each line is read alone, so it is a good guess and not a full parser. */

const MAX_LINE = 1000; // longer lines are usually generated files

const words = (text) => new Set(text.split(' '));
const C_WORDS = words('abstract as async await bool boolean break case catch char class const continue debugger def default defer delete do double elseif echo else enum export extends extension false final finally float fn for foreach from func fun function get go goto if impl implements import in include instanceof int interface internal is late let long match mixin module mut namespace new nil null of operator override package private protected pub public readonly required require_once return sealed self set short static string struct super switch this throw throws trait true try type typeof undefined union unsafe use using val var virtual void when where while with yield');
const HASH_WORDS = words('and as assert async await begin break case class continue def del do done elif else elsif end ensure esac except export false False fi finally for from function global if import in is lambda local module next nil None nonlocal not null or pass raise require rescue return self then true True try unless until when while with yield');
const SQL_WORDS = words('add all alter and as asc begin between by case column commit constraint create cross database default delete desc distinct drop else end exists foreign from full group having if in index inner insert into is join key left like limit not null offset on or order outer primary references returning right rollback select set table then truncate union unique update using values view when where with');

const STRING = String.raw`"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?`;
const NUMBER = String.raw`(?<![\w$])(?:0x[\da-fA-F]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?)\w*`;
const WORD = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const TAG = String.raw`(?<![\w)\]])<\/?[A-Za-z][\w.-]*`;

// comment, name, string, keyword and number are groups. A word is then a keyword, a call or nothing.
const make = ({ comment, name, string = STRING, keyword, number = NUMBER, isKeyword = () => false }) => ({
  isKeyword,
  parts: new RegExp([['comment', comment], ['name', name], ['string', string], ['keyword', keyword], ['number', number], ['word', WORD]]
    .filter(([, source]) => source).map(([group, source]) => `(?<${group}>${source})`).join('|'), 'gu'),
});
const C_COMMENT = String.raw`\/\/.*|\/\*.*?(?:\*\/|$)|(?<=^\s*)\*(?=[\s\/]|$).*|<!--.*?(?:-->|$)`;
const TICKS = `${STRING}|\`(?:[^\`\\\\]|\\\\.)*\`?`;

const C = make({ comment: C_COMMENT, string: TICKS, keyword: TAG, isKeyword: (word) => C_WORDS.has(word) });
const PHP = make({ comment: `${C_COMMENT}|#(?!\\[).*`, name: String.raw`\$\w+`, keyword: TAG, isKeyword: (word) => C_WORDS.has(word) });
const HASH = make({ comment: String.raw`(?<=^|\s)#.*`, isKeyword: (word) => HASH_WORDS.has(word) });
const KEYS = make({ comment: String.raw`(?<=^|\s)#.*`, name: String.raw`(?<=^\s*(?:-\s+)?)[\w.\/-]+(?=\s*[:=])`, isKeyword: (word) => ['true', 'false', 'null'].includes(word) });
const JSON_CODE = make({ comment: String.raw`\/\/.*`, name: String.raw`"(?:[^"\\]|\\.)*"(?=\s*:)`, isKeyword: (word) => ['true', 'false', 'null'].includes(word) });
const CSS = make({ comment: String.raw`\/\*.*?(?:\*\/|$)|(?<=^\s*)\/\/.*`, name: String.raw`(?<=^|[\s;{])(?:--)?[\w-]+(?=\s*:\s)`, keyword: String.raw`@[\w-]+`, number: String.raw`#[\da-fA-F]{3,8}\b|(?<![\w-])\d*\.?\d+(?:[a-z]+|%)?` });
const SQL = make({ comment: String.raw`--.*|\/\*.*?(?:\*\/|$)`, isKeyword: (word) => SQL_WORDS.has(word.toLowerCase()) });

const LANGUAGES = [
  [C, 'js jsx ts tsx mjs cjs mts cts java kt kts dart go rs swift c h cc cpp hpp cs m mm scala groovy gradle vue svelte astro html htm xml svg proto graphql gql'],
  [PHP, 'php'], [HASH, 'py rb sh bash zsh fish pl r ex exs tf'], [KEYS, 'yml yaml toml ini env conf properties'],
  [JSON_CODE, 'json jsonc json5 arb'], [CSS, 'css scss sass less'], [SQL, 'sql'],
];
const BY_ENDING = new Map(LANGUAGES.flatMap(([language, endings]) => endings.split(' ').map((ending) => [ending, language])));

/** Split a line into [text, kind]. kind is comment, string, number, keyword, call, name, or '' for plain text. */
export function colorize(text, path) {
  const language = BY_ENDING.get(path.slice(path.lastIndexOf('.') + 1).toLowerCase());
  if (!language || text.length > MAX_LINE) return [[text, '']];
  const found = [];
  let plainFrom = 0;
  for (const { 0: part, index, groups } of text.matchAll(language.parts)) {
    let kind = Object.keys(groups).find((group) => groups[group] !== undefined);
    if (kind === 'word') kind = language.isKeyword(part) ? 'keyword' : text[index + part.length] === '(' ? 'call' : '';
    if (!kind) continue;
    if (index > plainFrom) found.push([text.slice(plainFrom, index), '']);
    found.push([part, kind]);
    plainFrom = index + part.length;
  }
  if (plainFrom < text.length || !found.length) found.push([text.slice(plainFrom), '']);
  return found;
}
