// Сборка: создаёт оболочку, подключает клавиатуру, показывает загрузку.
import { Shell } from './shell.js';
import { TerminalView, playFrames } from './terminal.js';

const BOOT = {
  apa: [
    ['Апа-OS 1.0 — включаемся…', 'muted', 350],
    ['[ ок ] Апа надела очки', 'out', 220],
    ['[ ок ] Протёрла экран платочком', 'out', 220],
    ['[ ок ] Заварила чай (три ложки сахара)', 'out', 220],
    ['[ ок ] Проверила, поели ли внуки', 'out', 220],
    ['[ ?? ] Код от сундука… не помнит', 'err', 320],
    ['[ ок ] Файловая система: в памяти (и в голове у апы)', 'out', 300],
  ],
  retro: [
    ['APA BIOS v1.0  (C) 1985 Ayil Computing', 'muted', 300],
    ['Memory test: 640K OK', 'out', 250],
    ['Detecting chai drive... found', 'out', 250],
    ['Loading APA-DOS from RAM disk...', 'out', 400],
  ],
  cyber: [
    ['> neural link: handshake…', 'muted', 300],
    ['> jacking into APA-NET [██████████] 100%', 'accent', 350],
    ['> ICE bypassed (it was a tea cozy)', 'out', 300],
    ['> welcome back, runner', 'out', 300],
  ],
};

const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const storage = (() => {
  try {
    return window.localStorage;
  } catch {
    return null; // доступ к хранилищу запрещён — работаем без сохранения
  }
})();

const shell = new Shell({ storage });
const view = new TerminalView({
  output: document.getElementById('output'),
  input: document.getElementById('cmd'),
  prompt: document.getElementById('prompt'),
  screen: document.getElementById('screen'),
});
const input = view.input;
let playing = null; // идущая анимация (загрузка или hack)

function applyTheme(name) {
  document.documentElement.dataset.theme = name;
}

function play(frames) {
  view.setBusy(true);
  playing = playFrames(view, frames, { instant: reducedMotion() });
  return playing.done.then(() => {
    playing = null;
    view.setBusy(false);
  });
}

async function boot() {
  view.clear();
  view.setPrompt(shell.prompt());
  view.screen.classList.remove('booting');
  void view.screen.offsetWidth; // перезапуск CSS-анимации включения
  if (!reducedMotion()) view.screen.classList.add('booting');
  const frames = (BOOT[shell.theme] ?? BOOT.apa).map(([text, cls, delay]) => ({ text, cls, delay }));
  await play(frames);
  view.print('');
  let motd = 'Добро пожаловать в Апа-OS 1.0';
  try {
    motd = shell.vfs.read(['etc', 'motd']); // читаем напрямую, чтобы не засорять историю
  } catch {
    /* motd удалить нельзя, но на всякий случай есть запасной текст */
  }
  for (const t of motd.split('\n')) view.print(t, 'accent');
  view.print('Новичкам: cat readme.txt · квест: cd ayil · все команды: help', 'muted');
  view.print('');
}

function run(line) {
  view.echoCommand(shell.prompt(), line);
  const { lines, effects } = shell.execute(line);
  if (effects.clear) view.clear();
  view.printLines(lines);
  if (effects.theme) applyTheme(effects.theme);
  view.setPrompt(shell.prompt());
  if (effects.reboot) return boot();
  if (effects.anim) return play(effects.anim);
  return null;
}

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const line = input.value;
    input.value = '';
    run(line);
    return;
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault();
    input.value = shell.history.prev(input.value);
    queueMicrotask(() => input.setSelectionRange(input.value.length, input.value.length));
    return;
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    input.value = shell.history.next(input.value);
    return;
  }
  if (e.key === 'Tab') {
    e.preventDefault();
    const { line, options } = shell.complete(input.value);
    input.value = line;
    if (options.length) {
      view.echoCommand(shell.prompt(), line);
      view.print(options.join('   '), 'options');
    }
    return;
  }
  if (e.ctrlKey && (e.key === 'l' || e.key === 'L')) {
    e.preventDefault();
    view.clear();
    return;
  }
  if (e.ctrlKey && (e.key === 'c' || e.key === 'C') && input.selectionStart === input.selectionEnd) {
    e.preventDefault();
    view.echoCommand(shell.prompt(), `${input.value}^C`);
    input.value = '';
    shell.history.resetCursor();
  }
});

// Пока идёт анимация, любая клавиша или клик её пропускают.
document.addEventListener('keydown', (e) => {
  if (playing && !e.metaKey && !e.altKey) {
    e.preventDefault();
    playing.skip();
  }
});

document.getElementById('input-form').addEventListener('submit', (e) => e.preventDefault());

// Клик по экрану ставит курсор в строку ввода (если не выделяют текст).
view.screen.addEventListener('mouseup', () => {
  if (playing) return playing.skip();
  if (!window.getSelection()?.toString()) view.focus();
  return undefined;
});

applyTheme(shell.theme);
boot();
