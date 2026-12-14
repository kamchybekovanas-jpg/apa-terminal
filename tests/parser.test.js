// Тесты разбора команд: кавычки, пустой ввод, лишние пробелы, экранирование, перенаправление.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, tryParse, tokenize, quoteArg, ParseError } from '../js/parser.js';

const argv = (s) => parse(s).argv;

test('пустой ввод и строка из пробелов дают пустой argv', () => {
  assert.deepEqual(argv(''), []);
  assert.deepEqual(argv('    '), []);
  assert.deepEqual(argv('\t \t'), []);
  assert.deepEqual(argv(undefined), []);
  assert.equal(parse('   ').redirect, null);
});

test('лишние пробелы и табы схлопываются', () => {
  assert.deepEqual(argv('  ls    -a   '), ['ls', '-a']);
  assert.deepEqual(argv('cd\t\tnotes'), ['cd', 'notes']);
  assert.deepEqual(argv('echo   a    b'), ['echo', 'a', 'b']);
});

test('двойные кавычки: echo "hello world" не режется по пробелу', () => {
  assert.deepEqual(argv('echo "hello world"'), ['echo', 'hello world']);
  assert.deepEqual(argv('echo "  много   пробелов  "'), ['echo', '  много   пробелов  ']);
});

test('одинарные кавычки: всё буквально, двойные внутри сохраняются', () => {
  assert.deepEqual(argv(`echo 'a "b" c'`), ['echo', 'a "b" c']);
  assert.deepEqual(argv(`echo '\\n стоит как есть'`), ['echo', '\\n стоит как есть']);
});

test('экранирование внутри двойных кавычек: \\" и \\\\', () => {
  assert.deepEqual(argv('echo "say \\"hi\\""'), ['echo', 'say "hi"']);
  assert.deepEqual(argv('echo "C:\\\\apa"'), ['echo', 'C:\\apa']);
  assert.deepEqual(argv('echo "\\n"'), ['echo', '\\n'], 'другие \\x остаются как есть');
});

test('обратный слэш вне кавычек экранирует пробел', () => {
  assert.deepEqual(argv('cat my\\ file.txt'), ['cat', 'my file.txt']);
});

test('пустой аргумент в кавычках не теряется', () => {
  assert.deepEqual(argv('echo ""'), ['echo', '']);
  assert.deepEqual(argv("echo '' x"), ['echo', '', 'x']);
});

test('части одного слова склеиваются: "ab"cd и a"b c"d', () => {
  assert.deepEqual(argv('echo "ab"cd'), ['echo', 'abcd']);
  assert.deepEqual(argv('echo a"b c"d'), ['echo', 'ab cd']);
});

test('незакрытая кавычка — понятная ошибка, а не молча обрезанный текст', () => {
  assert.throws(() => parse('echo "oops'), ParseError);
  assert.throws(() => parse("echo 'oops"), /незакрытая кавычка '/);
  assert.equal(tryParse('echo "x').error, 'незакрытая кавычка "');
  assert.deepEqual(tryParse('echo "x').argv, []);
});

test('перенаправление > и >> с пробелами и без', () => {
  assert.deepEqual(parse('echo hi > f.txt'), { argv: ['echo', 'hi'], redirect: { op: '>', target: 'f.txt' } });
  assert.deepEqual(parse('echo hi >>f.txt'), { argv: ['echo', 'hi'], redirect: { op: '>>', target: 'f.txt' } });
  assert.deepEqual(parse('echo hi >f.txt'), { argv: ['echo', 'hi'], redirect: { op: '>', target: 'f.txt' } });
  assert.deepEqual(parse('echo "a b" > "my notes.txt"'), { argv: ['echo', 'a b'], redirect: { op: '>', target: 'my notes.txt' } });
});

test('> в кавычках — обычный текст', () => {
  assert.deepEqual(parse('echo ">"'), { argv: ['echo', '>'], redirect: null });
  assert.deepEqual(parse("echo 'a > b'"), { argv: ['echo', 'a > b'], redirect: null });
  assert.deepEqual(parse('echo a\\>b'), { argv: ['echo', 'a>b'], redirect: null });
});

test('ошибки перенаправления', () => {
  assert.throws(() => parse('echo hi >'), /после > нужен файл/);
  assert.throws(() => parse('echo hi > ""'), /после > нужен файл/);
  assert.throws(() => parse('> f.txt'), /перед > нужна команда/);
  assert.throws(() => parse('echo a > b > c'), /только одно/);
});

test('> внутри слова — обычный символ (решение из design.md)', () => {
  assert.deepEqual(parse('echo hi>f'), { argv: ['echo', 'hi>f'], redirect: null });
  assert.deepEqual(parse('echo <b>жирный</b>'), { argv: ['echo', '<b>жирный</b>'], redirect: null });
});

test('HTML в аргументах остаётся просто текстом', () => {
  assert.deepEqual(argv('echo <script>alert(1)</script>'), ['echo', '<script>alert(1)</script>']);
  assert.deepEqual(argv('echo "<img src=x onerror=alert(1)>"'), ['echo', '<img src=x onerror=alert(1)>']);
});

test('кириллица и эмодзи разбираются как обычные символы', () => {
  assert.deepEqual(argv('mkdir "Мои рецепты" 🍞'), ['mkdir', 'Мои рецепты', '🍞']);
});

test('tokenize отличает слова от операторов', () => {
  assert.deepEqual(tokenize('a >> b'), [
    { type: 'word', value: 'a' },
    { type: 'op', value: '>>' },
    { type: 'word', value: 'b' },
  ]);
});

test('quoteArg: обратное преобразование проходит через parse без потерь', () => {
  for (const s of ['plain', 'Мои рецепты', 'say "hi"', '', 'a\\b', 'x > y', "it's"]) {
    assert.deepEqual(argv(`echo ${quoteArg(s)}`), ['echo', s], s);
  }
});
