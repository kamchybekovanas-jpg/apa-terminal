// Пути и файловая система: выше корня, cd в файл, cat несуществующего, запертые папки.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VFS, FsError, resolve, toPath, prettyPath, validName, isValidTree, dir, file } from '../js/vfs.js';

const home = ['home', 'guest'];
const fresh = () =>
  new VFS(dir({ home: dir({ guest: dir({ 'a.txt': file('A'), docs: dir({}), box: dir({ in: file('x') }, { locked: true }), ro: file('r', { readonly: true }) }) }), tmp: dir() }));
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof FsError, `ожидалась FsError, а не ${e}`);
    return e.code;
  }
  return null;
};

test('cd ../../.. не уходит выше корня', () => {
  assert.deepEqual(resolve(home, '../../..'), []);
  assert.deepEqual(resolve(home, '../../../../../../etc'), ['etc']);
  assert.deepEqual(resolve([], '..'), []);
  assert.equal(toPath(resolve(home, '../../../..')), '/');
});

test('абсолютные, относительные, ~, ., лишние слэши', () => {
  assert.deepEqual(resolve(home, '/tmp'), ['tmp']);
  assert.deepEqual(resolve(['tmp'], '~'), home);
  assert.deepEqual(resolve(['tmp'], '~/docs'), [...home, 'docs']);
  assert.deepEqual(resolve(home, './docs/./'), [...home, 'docs']);
  assert.deepEqual(resolve(home, 'docs//..//a.txt'), [...home, 'a.txt']);
  assert.deepEqual(resolve(home, ''), home);
});

test('prettyPath сокращает домашнюю папку до ~', () => {
  assert.equal(prettyPath(home), '~');
  assert.equal(prettyPath([...home, 'docs']), '~/docs');
  assert.equal(prettyPath([]), '/');
  assert.equal(prettyPath(['home', 'guestbook']), '/home/guestbook');
});

test('войти в файл нельзя, в несуществующую папку тоже', () => {
  const fs = fresh();
  assert.equal(code(() => fs.enterDir([...home, 'a.txt'])), 'ENOTDIR');
  assert.equal(code(() => fs.enterDir([...home, 'nope'])), 'ENOENT');
  assert.equal(code(() => fs.enterDir([...home, 'a.txt', 'deeper'])), 'ENOTDIR');
  assert.equal(code(() => fs.enterDir([...home, 'docs'])), null);
});

test('cat папки и несуществующего файла — ошибки, а не undefined', () => {
  const fs = fresh();
  assert.equal(code(() => fs.read([...home, 'docs'])), 'EISDIR');
  assert.equal(code(() => fs.read([...home, 'nope.txt'])), 'ENOENT');
  assert.equal(fs.read([...home, 'a.txt']), 'A');
});

test('запертая папка: нельзя войти, посмотреть и прочитать внутри', () => {
  const fs = fresh();
  assert.equal(code(() => fs.enterDir([...home, 'box'])), 'ELOCKED');
  assert.equal(code(() => fs.list([...home, 'box'])), 'ELOCKED');
  assert.equal(code(() => fs.read([...home, 'box', 'in'])), 'ELOCKED');
  assert.equal(code(() => fs.touch([...home, 'box', 'new'])), 'ELOCKED');
});

test('mkdir: существующая, без родителя, -p, через файл', () => {
  const fs = fresh();
  assert.equal(code(() => fs.mkdir([...home, 'docs'])), 'EEXIST');
  assert.equal(code(() => fs.mkdir([...home, 'x', 'y'])), 'ENOENT');
  fs.mkdir([...home, 'x', 'y', 'z'], { parents: true });
  assert.equal(fs.nodeAt([...home, 'x', 'y', 'z']).type, 'dir');
  fs.mkdir([...home, 'x', 'y'], { parents: true }); // -p на существующей — не ошибка
  assert.equal(code(() => fs.mkdir([...home, 'a.txt', 'sub'], { parents: true })), 'ENOTDIR');
});

test('touch не затирает существующий файл и не превращает папку в файл', () => {
  const fs = fresh();
  fs.touch([...home, 'a.txt']);
  assert.equal(fs.read([...home, 'a.txt']), 'A');
  fs.touch([...home, 'docs']);
  assert.equal(fs.nodeAt([...home, 'docs']).type, 'dir');
  fs.touch([...home, 'new.txt']);
  assert.equal(fs.read([...home, 'new.txt']), '');
});

test('write / append, запись в папку и в readonly', () => {
  const fs = fresh();
  fs.write([...home, 'n.txt'], 'one\n');
  fs.write([...home, 'n.txt'], 'two\n', { append: true });
  assert.equal(fs.read([...home, 'n.txt']), 'one\ntwo\n');
  fs.write([...home, 'n.txt'], 'new\n');
  assert.equal(fs.read([...home, 'n.txt']), 'new\n');
  assert.equal(code(() => fs.write([...home, 'docs'], 'x')), 'EISDIR');
  assert.equal(code(() => fs.write([...home, 'ro'], 'x')), 'EACCES');
});

test('недопустимые имена, в том числе __proto__', () => {
  for (const bad of ['', '.', '..', 'a/b', '__proto__', 'x'.repeat(65)]) assert.equal(validName(bad), false, bad);
  assert.equal(validName('Мои рецепты 🍞'), true);
  const fs = fresh();
  assert.equal(code(() => fs.mkdir([...home, '__proto__'])), 'EINVAL');
  assert.equal(Object.getPrototypeOf(fs.nodeAt(home).children), Object.prototype);
});

test('rm: корень, непустая папка без -r, вещи апы', () => {
  const fs = fresh();
  assert.equal(code(() => fs.remove([])), 'EACCES');
  fs.mkdir([...home, 'docs', 'inner']);
  assert.equal(code(() => fs.remove([...home, 'docs'])), 'ENOTEMPTY');
  fs.remove([...home, 'docs'], { recursive: true });
  assert.equal(fs.exists([...home, 'docs']), false);
  assert.equal(code(() => fs.remove([...home, 'ro'])), 'EACCES');
  assert.equal(code(() => fs.remove(home, { recursive: true })), 'EACCES', 'внутри есть вещи апы');
});

test('isValidTree отбрасывает битые сохранения', () => {
  assert.equal(isValidTree(fresh().root), true);
  assert.equal(isValidTree(null), false);
  assert.equal(isValidTree({ type: 'dir', children: [] }), false);
  assert.equal(isValidTree({ type: 'dir', children: { a: { type: 'file', content: 5 } } }), false);
  assert.equal(isValidTree({ type: 'dir', children: { '..': { type: 'dir', children: {} } } }), false);
});
