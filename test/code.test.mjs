import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPage } from './helpers.mjs';

const { colorize } = await loadPage('code.js');
const colored = (text, path) => colorize(text, path).filter(([, kind]) => kind).map(([part, kind]) => `${kind}:${part}`);

test('code in a diff has colors for words, text, numbers, calls and comments', () => {
  assert.deepEqual(colored(`const limit = load("a // b", 1000); // why`, 'src/a.controller.js'),
    ['storage:const', 'declared:limit', 'operator:=', 'call:load', 'string:"a // b"', 'number:1000', 'comment:// why']);
  assert.deepEqual(colored('  return x  # done', 'a.py'), ['keyword:return', 'comment:# done']);
  assert.deepEqual(colored('  "name": "graph",', 'package.json'), ['name:"name"', 'string:"graph"']);
  assert.deepEqual(colored('select id from orders -- all', 'q.sql'), ['keyword:select', 'keyword:from', 'comment:-- all']);
  assert.deepEqual(colored('  color: #fff;', 'a.css'), ['name:color', 'number:#fff']);
  assert.deepEqual(colored(' * More about it', 'a.ts'), ['comment:* More about it']);
});

test('names, patterns and properties are told apart as in the editor', () => {
  assert.deepEqual(colored('const run = async (a) => a.type.replace(/[/"]/g, MAX_SIZE);', 'a.ts'),
    ['storage:const', 'call:run', 'operator:=', 'storage:async', 'operator:=>', 'call:replace', 'regexp:/[/"]/g', 'declared:MAX_SIZE']);
  assert.deepEqual(colored('type: a / b / c, ok: true', 'a.js'), ['constant:true']);
  assert.deepEqual(colored('$a->go($b);', 'a.php'), ['variable:$a', 'operator:->', 'call:go', 'variable:$b']);
  assert.deepEqual(colored('<Button wide>Hi</Button>', 'a.tsx'), ['tag:Button', 'tag:Button']);
});

test('coloring never changes a character, whatever the text is', () => {
  const lines = ['', '   ', '"never closed', "it's <b>x</b> `${a}` \\ /* open", '日本語 = "ü"', '<div class="a" @click="b">', '$a = $b ?? 1.5e3;', 'x'.repeat(5000)];
  for (const line of lines) for (const path of ['a.js', 'a.py', 'a.vue', 'a.php', 'a.yml', 'a.css', 'a.sql', 'a.json', 'README', 'a.txt']) {
    assert.equal(colorize(line, path).map(([part]) => part).join(''), line, path);
  }
});

test('a file that is not code stays plain', () => {
  assert.deepEqual(colored('return the "book" for 5', 'notes.txt'), []);
});
