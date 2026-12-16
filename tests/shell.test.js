// Команды целиком: ловушки из задания, перенаправление, квест, сохранение, автодополнение.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Shell, STATE_KEY } from '../js/shell.js';

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const sh = (storage = memoryStorage()) => new Shell({ storage, now: () => new Date('2026-12-14T15:00:00'), random: () => 0 });
const out = (s, cmd) => s.execute(cmd).lines.map((l) => l.text).join('\n');
const errs = (s, cmd) => s.execute(cmd).lines.filter((l) => l.cls === 'err').map((l) => l.text);

test('уровень 1: pwd, ls, cd, cat, mkdir, touch, echo', () => {
  const s = sh();
  assert.equal(out(s, 'pwd'), '/home/guest');
  assert.equal(out(s, 'ls'), 'ayil/\nnotes/\nreadme.txt');
  assert.match(out(s, 'ls -a'), /\.secret/);
  s.execute('mkdir recipes');
  s.execute('cd recipes');
  assert.equal(s.prompt(), 'гость@апа:~/recipes$');
  s.execute('touch plov.txt');
  assert.equal(out(s, 'ls'), 'plov.txt');
  assert.equal(out(s, 'cat plov.txt'), '');
  assert.equal(out(s, 'echo   Привет,    апа!  '), 'Привет, апа!');
  s.execute('cd');
  assert.equal(out(s, 'pwd'), '/home/guest');
  s.execute('cd -');
  assert.equal(out(s, 'pwd'), '/home/guest/recipes');
});

test('ловушка «пути»: cd ../../.. упирается в корень', () => {
  const s = sh();
  assert.deepEqual(errs(s, 'cd ../../../../../..'), []);
  assert.equal(out(s, 'pwd'), '/');
  assert.equal(s.prompt(), 'гость@апа:/$');
  assert.equal(out(s, 'ls'), 'etc/\nhome/\ntmp/');
});

test('ловушка «пути»: cd в файл, в несуществующее, cat несуществующего и папки', () => {
  const s = sh();
  assert.deepEqual(errs(s, 'cd readme.txt'), ['cd: не папка: readme.txt']);
  assert.deepEqual(errs(s, 'cd nowhere'), ['cd: нет такой папки: nowhere']);
  assert.match(out(s, 'cd nowhere'), /Вы сейчас в ~/);
  assert.deepEqual(errs(s, 'cat nope.txt'), ['cat: нет такого файла: nope.txt']);
  assert.deepEqual(errs(s, 'cat notes'), ['cat: это папка: notes']);
  assert.deepEqual(errs(s, 'cat'), ['cat: какой файл показать? Например: cat readme.txt']);
  assert.equal(out(s, 'pwd'), '/home/guest', 'после ошибок cd остаёмся на месте');
});

test('ловушка «парсинг»: echo "hello world" — один аргумент, пробелы целы', () => {
  const s = sh();
  assert.equal(out(s, 'echo "hello   world"'), 'hello   world');
  s.execute('mkdir "Мои рецепты"');
  assert.match(out(s, 'ls'), /Мои рецепты\//);
  s.execute('cd "Мои рецепты"');
  assert.equal(out(s, 'pwd'), '/home/guest/Мои рецепты');
  assert.deepEqual(errs(s, 'echo "не закрыл'), ['апа-sh: незакрытая кавычка "']);
});

test('ловушка «XSS»: HTML и скрипты остаются текстом в выводе и в файлах', () => {
  const s = sh();
  assert.equal(out(s, 'echo <script>alert(1)</script>'), '<script>alert(1)</script>');
  assert.equal(out(s, 'echo "<img src=x onerror=alert(1)>"'), '<img src=x onerror=alert(1)>');
  s.execute('echo "<b>жирный?</b>" > page.html');
  assert.equal(out(s, 'cat page.html'), '<b>жирный?</b>');
  s.execute('mkdir "<svg onload=alert(1)>"');
  assert.match(out(s, 'ls'), /<svg onload=alert\(1\)>\//);
});

test('ловушка «история»: пустые и дубли не пишутся, история переживает перезагрузку', () => {
  const storage = memoryStorage();
  const s = sh(storage);
  ['ls', '', '   ', 'ls', 'pwd', 'pwd'].forEach((c) => s.execute(c));
  assert.equal(out(s, 'history'), '1  ls\n2  pwd\n3  history');
  const reloaded = sh(storage);
  assert.deepEqual(reloaded.history.items, ['ls', 'pwd', 'history']);
  reloaded.execute('history -c');
  assert.deepEqual(reloaded.history.items, []);
});

test('перенаправление > и >>, любой команды; ошибки не попадают в файл', () => {
  const s = sh();
  s.execute('echo первая > log.txt');
  s.execute('echo вторая >> log.txt');
  assert.equal(out(s, 'cat log.txt'), 'первая\nвторая');
  s.execute('echo заново > log.txt');
  assert.equal(out(s, 'cat log.txt'), 'заново');
  s.execute('ls > list.txt');
  assert.match(out(s, 'cat list.txt'), /readme\.txt/);
  assert.deepEqual(errs(s, 'echo x > notes'), ['echo: это папка: notes']);
  assert.deepEqual(errs(s, 'echo x > /etc/motd'), ['echo: только для чтения (это файл апы): /etc/motd']);
  assert.deepEqual(errs(s, 'cat nope > out.txt'), ['cat: нет такого файла: nope']);
  assert.equal(out(s, 'cat out.txt'), '');
});

test('mkdir/touch/rm: понятные ошибки', () => {
  const s = sh();
  assert.deepEqual(errs(s, 'mkdir notes'), ['mkdir: уже существует: /home/guest/notes']);
  assert.deepEqual(errs(s, 'mkdir a/b'), ['mkdir: нет папки: /home/guest/a']);
  assert.deepEqual(errs(s, 'mkdir -p a/b/c'), []);
  assert.deepEqual(errs(s, 'mkdir -z x'), ['mkdir: неизвестный ключ -z']);
  assert.deepEqual(errs(s, 'touch nope/x.txt'), ['touch: нет папки: /home/guest/nope']);
  assert.deepEqual(errs(s, 'rm a'), ['rm: папка не пустая (нужен -r)']);
  assert.deepEqual(errs(s, 'rm -r a'), []);
  assert.deepEqual(errs(s, 'rm -rf /'), ['rm: корень удалять нельзя']);
  assert.deepEqual(errs(s, 'rm /etc/motd'), ['rm: это трогать нельзя — вещь апы']);
  s.execute('cd notes');
  assert.deepEqual(errs(s, 'rm -r ../notes'), ['rm: нельзя удалить папку, в которой вы стоите (сначала cd ..)']);
});

test('неизвестная команда и подсказка', () => {
  const s = sh();
  assert.deepEqual(out(s, 'lss').split('\n'), ['апа-sh: команда не найдена: lss', 'Может, вы имели в виду: ls?']);
  assert.match(out(s, 'qwertyuiop'), /Апа такого не знает/);
});

test('квест: нужны cd, cat и ls -a; сундук открывается только верным кодом', () => {
  const s = sh();
  assert.deepEqual(errs(s, 'cd ayil/yurt/sunduk'), ['cd: сундук заперт. Нужен код из трёх цифр: open 123']);
  assert.deepEqual(errs(s, 'cat ayil/yurt/sunduk/recipe.txt'), ['cat: заперто — сначала найдите код (cat ~/ayil/start.txt): ayil/yurt/sunduk/recipe.txt']);
  s.execute('cd ayil');
  assert.match(out(s, 'cat yurt/tor/note.txt'), /Первая цифра — 4[\s\S]*Найдена цифра №1/);
  assert.doesNotMatch(out(s, 'ls saray/koi'), /pod_senom/, 'без -a не видно');
  assert.match(out(s, 'ls -a saray/koi'), /\.pod_senom/);
  assert.match(out(s, 'cat saray/koi/.pod_senom'), /Вторая цифра — 7/);
  assert.match(out(s, 'cat ogorod/morkov.txt'), /Найдена цифра №3/);
  assert.match(out(s, 'quest'), /Найдено цифр: 3 из 3/);
  assert.deepEqual(errs(s, 'open 12'), ['open: код — это ровно три цифры']);
  assert.deepEqual(errs(s, 'open 123'), ['Не подходит. Апа качает головой.']);
  assert.match(out(s, 'open 4 7 3'), /Сундук открылся/);
  s.execute('cd yurt/sunduk');
  assert.match(out(s, 'cat recipe.txt'), /БООРСОКИ[\s\S]*ПОБЕДА/);
  assert.match(out(s, 'quest'), /Пройден/);
  assert.deepEqual(errs(s, 'rm recipe.txt'), ['rm: это трогать нельзя — вещь апы']);
});

test('состояние сохраняется: файлы, папка, квест и тема после «перезагрузки»', () => {
  const storage = memoryStorage();
  const a = sh(storage);
  a.execute('mkdir mine');
  a.execute('cd mine');
  a.execute('echo память > m.txt');
  a.execute('theme retro');
  a.execute('cat ~/ayil/yurt/tor/note.txt');
  const b = sh(storage);
  assert.equal(out(b, 'pwd'), '/home/guest/mine');
  assert.equal(out(b, 'cat m.txt'), 'память');
  assert.equal(b.theme, 'retro');
  assert.deepEqual(b.quest.found, [1]);
  b.execute('reset --yes');
  assert.equal(out(b, 'pwd'), '/home/guest');
  assert.deepEqual(errs(b, 'cat mine/m.txt'), ['cat: нет такого файла: mine/m.txt']);
  assert.equal(b.theme, 'retro', 'reset не сбрасывает выбранную тему');
});

test('битое сохранение не ломает терминал', () => {
  const storage = memoryStorage();
  storage.setItem(STATE_KEY, '{"fs": {"type":"dir","children":{"..":{}}}, "cwd": ["nope"], "theme": "<script>"}');
  const s = sh(storage);
  assert.equal(out(s, 'pwd'), '/home/guest');
  assert.equal(s.theme, 'apa');
  storage.setItem(STATE_KEY, 'не json');
  assert.equal(out(sh(storage), 'ls'), 'ayil/\nnotes/\nreadme.txt');
});

test('Tab: команды и пути', () => {
  const s = sh();
  assert.deepEqual(s.complete('hi'), { line: 'history ', options: [] });
  assert.deepEqual(s.complete('cd ay'), { line: 'cd ayil/', options: [] });
  assert.deepEqual(s.complete('cat ayil/st'), { line: 'cat ayil/start.txt ', options: [] });
  assert.deepEqual(s.complete('ls ayil/').options, ['ogorod/', 'saray/', 'start.txt', 'yurt/']);
  assert.deepEqual(s.complete('cat ayil/saray/koi/.p'), { line: 'cat ayil/saray/koi/.pod_senom ', options: [] });
  assert.deepEqual(s.complete('t').options.sort(), ['theme', 'touch', 'tree']);
  assert.deepEqual(s.complete('cat zzz'), { line: 'cat zzz', options: [] });
});

test('характер: fortune, koysay, chai/coffee, hack, theme, пасхалки', () => {
  const s = sh();
  assert.match(out(s, 'fortune'), /Сабыр/);
  assert.match(out(s, 'koysay Салам'), /< Салам >/);
  assert.match(out(s, 'cowsay'), /Сабыр/, 'cowsay — псевдоним koysay');
  assert.match(out(s, 'coffee'), /В этом доме пьют чай/);
  const hack = s.execute('hack');
  assert.ok(hack.effects.anim.length > 5);
  assert.deepEqual(s.execute('theme cyber').effects, { theme: 'cyber' });
  assert.deepEqual(errs(s, 'theme pink'), ['theme: нет такой темы: pink (есть: apa, retro, cyber)']);
  assert.match(out(s, 'sudo rm -rf /'), /Отойди от компьютера/);
  assert.match(out(s, 'cat ~/.secret'), /конфеты/);
  assert.match(out(s, 'xyzzy'), /Colossal Cave/);
  assert.doesNotMatch(out(s, 'help'), /xyzzy/, 'пасхалки не светятся в help');
  assert.deepEqual(s.execute('clear').effects, { clear: true });
});

test('cd по относительному пути не из той папки — подсказка с полным путём', () => {
  const s = sh();
  const text = out(s, 'cd yurt/sunduk');
  assert.match(text, /cd: нет такой папки: yurt\/sunduk/);
  assert.match(text, /Вы сейчас в ~ — путь считается отсюда/);
  assert.match(text, /Такая папка есть: cd ~\/ayil\/yurt\/sunduk/);
  s.execute('open 473');
  s.execute('cd ~/ayil/yurt/sunduk');
  assert.equal(out(s, 'pwd'), '/home/guest/ayil/yurt/sunduk');
});
