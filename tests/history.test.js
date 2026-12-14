// История: дубли, пустые команды, сохранение между перезагрузками, черновик при листании.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, safeStorage } from '../js/history.js';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};

test('пустые и пробельные команды не записываются', () => {
  const h = new History(safeStorage(memoryStorage()));
  assert.equal(h.add(''), false);
  assert.equal(h.add('   '), false);
  assert.deepEqual(h.items, []);
});

test('повтор подряд не дублируется, но та же команда позже — записывается', () => {
  const h = new History(safeStorage(memoryStorage()));
  h.add('ls');
  h.add('ls');
  h.add('pwd');
  h.add('ls');
  assert.deepEqual(h.items, ['ls', 'pwd', 'ls']);
});

test('история переживает «перезагрузку страницы»', () => {
  const storage = memoryStorage();
  const a = new History(safeStorage(storage));
  a.add('cd ayil');
  a.add('cat start.txt');
  const b = new History(safeStorage(storage)); // новая страница, то же хранилище
  assert.deepEqual(b.items, ['cd ayil', 'cat start.txt']);
});

test('↑/↓ листают и возвращают недописанную строку', () => {
  const h = new History(safeStorage(memoryStorage()));
  h.add('one');
  h.add('two');
  assert.equal(h.prev('черн'), 'two');
  assert.equal(h.prev('two'), 'one');
  assert.equal(h.prev('one'), 'one', 'выше первой не уходит');
  assert.equal(h.next('one'), 'two');
  assert.equal(h.next('two'), 'черн', 'после последней — черновик');
  assert.equal(h.next('черн'), 'черн');
});

test('лимит записей и битые данные в хранилище', () => {
  const storage = memoryStorage();
  const h = new History(safeStorage(storage), { max: 3 });
  ['a', 'b', 'c', 'd'].forEach((x) => h.add(x));
  assert.deepEqual(h.items, ['b', 'c', 'd']);
  storage.setItem('apa-terminal:history', '{не json');
  assert.deepEqual(new History(safeStorage(storage)).items, []);
  storage.setItem('apa-terminal:history', JSON.stringify(['ok', 5, '', null]));
  assert.deepEqual(new History(safeStorage(storage)).items, ['ok']);
});

test('без localStorage (приватный режим) всё работает, просто не сохраняется', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('quota'); }, removeItem() { throw new Error('x'); } };
  const h = new History(safeStorage(broken));
  assert.equal(h.add('ls'), true);
  assert.deepEqual(h.items, ['ls']);
  assert.deepEqual(new History(safeStorage(null)).items, []);
});
