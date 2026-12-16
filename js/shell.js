// Оболочка: разбирает строку, вызывает команду, применяет перенаправление, хранит состояние.
// Чистый модуль: ни DOM, ни сети, ни eval. Вывод — массив строк { text, cls }, а как его показать,
// решает terminal.js (только через textContent).
import { tryParse, quoteArg } from './parser.js';
import { VFS, FsError, HOME, resolve, toPath, prettyPath, isValidTree } from './vfs.js';
import { History, safeStorage } from './history.js';
import { initialTree, QUEST_CODE } from './fs-data.js';
import { FORTUNES } from './fortunes.js';

export const STATE_KEY = 'apa-terminal:state';
export const THEMES = ['apa', 'retro', 'cyber'];
const HOME_PARTS = HOME.split('/').filter(Boolean);

// ---------- вывод ----------
const line = (text = '', cls = 'out') => ({ text: String(text), cls });
const lines = (text, cls) => String(text).split('\n').map((t) => line(t, cls));
const err = (text) => line(text, 'err');

/** Расстояние Левенштейна — для подсказки «может, вы имели в виду…». */
function distance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) dp[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}

function wrap(text, width) {
  const out = [];
  for (const para of String(text).split('\n')) {
    let cur = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (!cur) cur = word;
      else if ([...cur].length + 1 + [...word].length <= width) cur += ` ${word}`;
      else {
        out.push(cur);
        cur = word;
      }
      while ([...cur].length > width) {
        out.push([...cur].slice(0, width).join(''));
        cur = [...cur].slice(width).join('');
      }
    }
    out.push(cur);
  }
  return out;
}

function bubble(text, width = 38) {
  const rows = wrap(text || 'Бэээ!', width);
  const w = Math.max(...rows.map((r) => [...r].length));
  const pad = (r) => r + ' '.repeat(w - [...r].length);
  const body =
    rows.length === 1
      ? [`< ${pad(rows[0])} >`]
      : rows.map((r, i) => {
          const [l, rr] = i === 0 ? ['/', '\\'] : i === rows.length - 1 ? ['\\', '/'] : ['|', '|'];
          return `${l} ${pad(r)} ${rr}`;
        });
  return [` ${'_'.repeat(w + 2)}`, ...body, ` ${'-'.repeat(w + 2)}`];
}

const SHEEP = String.raw`        \
         \    ___
            .(o o).@@@@@@@@@
             \ - /@@@@@@@@@@@@
              ''@@@@@@@@@@@@@@
                 ||       ||
                 ^^       ^^`;

const PIALA = String.raw`        ( (   (
         ) )   )
      ...........
      |         |]
      \  чай    /
       '._____.'`;

const YURT = String.raw`        _/\_
      _/    \_
    _/  ____  \_
   /___/    \___\
   |  | ◇◇ |    |
   |__|____|____|`;

// ---------- оболочка ----------
export class Shell {
  /**
   * @param {object} opts
   * @param {Storage} [opts.storage] localStorage или совместимый объект
   * @param {() => Date} [opts.now]
   * @param {() => number} [opts.random]
   */
  constructor({ storage = null, now = () => new Date(), random = Math.random } = {}) {
    this.store = safeStorage(storage);
    this.now = now;
    this.random = random;
    this.startedAt = now();
    this.history = new History(this.store);
    this.load();
  }

  // ----- состояние -----
  freshState() {
    this.vfs = new VFS(initialTree());
    this.cwd = [...HOME_PARTS];
    this.prevCwd = null;
    this.quest = { found: [], opened: false, won: false, tries: 0 };
    this.theme = this.theme && THEMES.includes(this.theme) ? this.theme : 'apa';
  }

  load() {
    this.freshState();
    const raw = this.store.get(STATE_KEY);
    if (!raw) return;
    try {
      const s = JSON.parse(raw);
      if (isValidTree(s.fs)) this.vfs = new VFS(s.fs);
      if (Array.isArray(s.cwd) && s.cwd.every((p) => typeof p === 'string')) {
        try {
          this.vfs.enterDir(s.cwd);
          this.cwd = s.cwd;
        } catch {
          this.cwd = [...HOME_PARTS];
        }
      }
      if (s.quest && typeof s.quest === 'object') {
        this.quest = {
          found: Array.isArray(s.quest.found) ? s.quest.found.filter((n) => [1, 2, 3].includes(n)) : [],
          opened: s.quest.opened === true,
          won: s.quest.won === true,
          tries: Number.isInteger(s.quest.tries) ? s.quest.tries : 0,
        };
      }
      if (THEMES.includes(s.theme)) this.theme = s.theme;
    } catch {
      this.freshState(); // битое сохранение — тихо начинаем заново
    }
  }

  save() {
    this.store.set(STATE_KEY, JSON.stringify({ fs: this.vfs.toJSON(), cwd: this.cwd, quest: this.quest, theme: this.theme }));
  }

  prompt() {
    return `гость@апа:${prettyPath(this.cwd)}$`;
  }

  path(p) {
    return resolve(this.cwd, p);
  }

  // ----- выполнение -----
  /**
   * Выполнить строку ввода.
   * @returns {{ lines: {text:string, cls:string}[], effects: object }}
   */
  execute(input) {
    const text = String(input ?? '');
    this.history.add(text);
    const parsed = tryParse(text);
    if (parsed.error) return { lines: [err(`апа-sh: ${parsed.error}`)], effects: {} };
    if (parsed.argv.length === 0) return { lines: [], effects: {} };

    const [name, ...args] = parsed.argv;
    const cmd = COMMANDS[name] ?? COMMANDS[ALIASES[name]];
    let result;
    if (!cmd) {
      result = { lines: this.notFound(name) };
    } else {
      try {
        result = cmd.run.call(this, args, { name, redirect: parsed.redirect }) ?? {};
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        result = { lines: [err(`${name}: ${e.message}`)] };
      }
    }
    const out = { lines: result.lines ?? [], effects: result.effects ?? {} };

    if (parsed.redirect) {
      const normal = out.lines.filter((l) => l.cls !== 'err');
      const errors = out.lines.filter((l) => l.cls === 'err');
      const body = (out.effects.anim ? out.effects.anim.filter((f) => f.cls !== 'err') : normal).map((l) => l.text).join('\n');
      out.effects = {};
      out.lines = errors;
      try {
        this.vfs.write(this.path(parsed.redirect.target), body === '' && normal.length === 0 ? '' : `${body}\n`, { append: parsed.redirect.op === '>>' });
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        const t = parsed.redirect.target;
        out.lines.push(['EISDIR', 'ENOTDIR', 'ELOCKED'].includes(e.code) ? this.fsErr(name, e, t) : err(`${name}: ${e.message}${e.code === 'EACCES' ? `: ${t}` : ''}`));
      }
    }
    this.save();
    return out;
  }

  notFound(name) {
    const names = Object.keys(COMMANDS).filter((n) => !COMMANDS[n].hidden);
    const best = names.map((n) => [n, distance(name, n)]).sort((a, b) => a[1] - b[1])[0];
    const out = [err(`апа-sh: команда не найдена: ${name}`)];
    if (best && best[1] <= 2 && name.length > 1) out.push(line(`Может, вы имели в виду: ${best[0]}?`, 'muted'));
    else out.push(line('Апа такого не знает. Наберите help.', 'muted'));
    return out;
  }

  fsErr(cmd, e, arg) {
    // Для mkdir/touch/rm сообщение ФС точнее («нет папки: /home/guest/a»), для остальных — имя, как его ввели.
    const enoent = { cd: 'нет такой папки', cat: 'нет такого файла', ls: 'нет такого файла или папки', tree: 'нет такой папки' }[cmd];
    const msg = {
      ENOENT: enoent,
      ENOTDIR: 'не папка',
      EISDIR: 'это папка',
      ELOCKED: 'заперто — сначала найдите код (cat ~/ayil/start.txt)',
    }[e.code];
    return err(msg ? `${cmd}: ${msg}: ${arg}` : `${cmd}: ${e.message}`);
  }

  /** Выполнить fn для каждого аргумента, собирая ошибки ФС в понятные строки. */
  each(cmd, args, fn) {
    const out = [];
    for (const a of args) {
      try {
        const r = fn(a);
        if (r) out.push(...r);
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        out.push(this.fsErr(cmd, e, a));
      }
    }
    return out;
  }

  /** Подсказка, когда относительный путь не найден: где вы сейчас и где такая папка есть. */
  cdHint(arg) {
    const want = arg.split('/').filter((x) => x && x !== '.');
    if (want.length === 0 || want.includes('..')) return [line(`Вы сейчас в ${prettyPath(this.cwd)} — путь считается отсюда (pwd покажет, где вы).`, 'muted')];
    const found = [];
    const walk = (node, parts) => {
      if (node.type !== 'dir' || found.length >= 3) return;
      const tail = parts.slice(-want.length);
      if (parts.length >= want.length && tail.every((p, i) => p === want[i])) found.push(parts);
      for (const [name, child] of Object.entries(node.children)) walk(child, [...parts, name]);
    };
    walk(this.vfs.root, []);
    const out = [line(`Вы сейчас в ${prettyPath(this.cwd)} — путь считается отсюда.`, 'muted')];
    if (found.length) out.push(line(`Такая папка есть: cd ${prettyPath(found[0])}`, 'muted'));
    return out;
  }

  // ----- автодополнение -----
  /** Дополнить строку по Tab. Возвращает { line, options }. */
  complete(input) {
    const text = String(input ?? '');
    if ((text.match(/"/g) || []).length % 2 === 1 || (text.match(/'/g) || []).length % 2 === 1) return { line: text, options: [] };
    const m = /^(.*?)(\S*)$/.exec(text);
    const before = m[1];
    const word = m[2];
    const isCommand = before.trim() === '';
    let candidates;
    if (isCommand) {
      candidates = Object.keys(COMMANDS)
        .filter((n) => !COMMANDS[n].hidden && n.startsWith(word))
        .map((n) => ({ value: n, suffix: ' ' }));
    } else {
      const slash = word.lastIndexOf('/');
      const dirPart = slash >= 0 ? word.slice(0, slash + 1) : '';
      const prefix = slash >= 0 ? word.slice(slash + 1) : word;
      try {
        const entries = this.vfs.list(this.path(dirPart || '.'), { all: prefix.startsWith('.') });
        candidates = entries
          .filter((e) => e.name.startsWith(prefix))
          .map((e) => ({ value: dirPart + e.name, suffix: e.type === 'dir' ? '/' : ' ' }));
      } catch {
        candidates = [];
      }
    }
    if (candidates.length === 0) return { line: text, options: [] };
    if (candidates.length === 1) {
      const c = candidates[0];
      const v = /[\s"'\\]/.test(c.value) ? quoteArg(c.value) : c.value;
      return { line: before + v + c.suffix, options: [] };
    }
    let common = candidates[0].value;
    for (const c of candidates) {
      while (!c.value.startsWith(common)) common = common.slice(0, -1);
    }
    const shown = candidates.map((c) => c.value.slice(c.value.lastIndexOf('/') + 1) + (c.suffix === '/' ? '/' : ''));
    return { line: before + (common.length > word.length && !/[\s"'\\]/.test(common) ? common : word), options: shown };
  }
}

// ---------- команды ----------
const fmtDate = (d) =>
  d.toLocaleString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function treeLines(node, prefix, all) {
  const names = Object.keys(node.children)
    .filter((n) => all || !n.startsWith('.'))
    .sort((a, b) => a.localeCompare(b, 'ru'));
  const out = [];
  names.forEach((name, i) => {
    const child = node.children[name];
    const last = i === names.length - 1;
    const label = child.type === 'dir' ? `${name}/${child.locked ? '  (заперто)' : ''}` : name;
    out.push(line(`${prefix}${last ? '└── ' : '├── '}${label}`, child.type === 'dir' ? 'dir' : 'out'));
    if (child.type === 'dir' && !child.locked) out.push(...treeLines(child, prefix + (last ? '    ' : '│   '), all));
  });
  return out;
}

function flags(args, allowed) {
  const opts = new Set();
  const rest = [];
  let endOfFlags = false;
  for (const a of args) {
    if (!endOfFlags && a === '--') {
      endOfFlags = true;
      continue;
    }
    if (!endOfFlags && /^-[a-zA-Z]+$/.test(a)) {
      for (const ch of a.slice(1)) {
        if (!allowed.includes(ch)) throw new FsError('EINVAL', `неизвестный ключ -${ch}`);
        opts.add(ch);
      }
      continue;
    }
    rest.push(a);
  }
  return { opts, rest };
}

const HACK_FRAMES = [
  ['Апа надевает очки…', 500],
  ['Подключаюсь к соседскому Wi-Fi «Asylbek_5G»…', 700],
  ['[#.........] 10%', 250],
  ['[###.......] 30%', 250],
  ['[#####.....] 50%  — обхожу файрвол (это кот на роутере)', 500],
  ['[#######...] 70%', 250],
  ['[#########.] 90%  — подбираю пароль: 1234567…', 600],
  ['[##########] 100%', 300],
];

export const COMMANDS = {
  help: {
    summary: 'список команд или справка: help cd',
    run(args) {
      if (args[0]) {
        const c = COMMANDS[args[0]] ?? COMMANDS[ALIASES[args[0]]];
        if (!c || c.hidden) return { lines: [err(`help: нет такой команды: ${args[0]}`)] };
        return { lines: [line(`${args[0]} — ${c.summary}`, 'accent'), ...(c.usage ? lines(c.usage, 'muted') : [])] };
      }
      const groups = [
        ['Файлы и папки', ['ls', 'cd', 'pwd', 'cat', 'mkdir', 'touch', 'echo', 'rm', 'tree']],
        ['Терминал', ['help', 'clear', 'history', 'theme', 'date', 'whoami', 'neofetch', 'reboot', 'reset']],
        ['Апа', ['fortune', 'koysay', 'chai', 'hack', 'quest', 'open']],
      ];
      const out = [line('Команды Апа-терминала:', 'accent')];
      for (const [title, names] of groups) {
        out.push(line(''), line(title, 'muted'));
        for (const n of names) out.push(line(`  ${n.padEnd(9)} ${COMMANDS[n].summary}`));
      }
      out.push(line(''), line('↑/↓ — история, Tab — дополнить, Ctrl+L — очистить, Ctrl+C — отменить строку.', 'muted'));
      out.push(line('Вывод можно записать в файл: ls > list.txt, fortune >> mudrost.txt', 'muted'));
      return { lines: out };
    },
  },

  ls: {
    summary: 'что лежит в папке (ls -a — со скрытыми)',
    usage: 'ls [-a] [путь…]\nПапки показаны с / на конце. Файлы, начинающиеся с точки, скрыты без -a.',
    run(args) {
      const { opts, rest } = flags(args, ['a', 'l']);
      const targets = rest.length ? rest : ['.'];
      const out = [];
      targets.forEach((t, i) => {
        try {
          const entries = this.vfs.list(this.path(t), { all: opts.has('a') });
          if (targets.length > 1) out.push(line(`${t}:`, 'muted'));
          if (entries.length === 0 && targets.length === 1) out.push(line('(пусто)', 'muted'));
          for (const e of entries) {
            const locked = e.type === 'dir' && e.node.locked ? '  (заперто)' : '';
            out.push(line(e.type === 'dir' && !e.self ? `${e.name}/${locked}` : e.name, e.type === 'dir' ? 'dir' : 'out'));
          }
          if (targets.length > 1 && i < targets.length - 1) out.push(line(''));
        } catch (e) {
          if (!(e instanceof FsError)) throw e;
          out.push(this.fsErr('ls', e, t));
        }
      });
      return { lines: out };
    },
  },

  cd: {
    summary: 'перейти в папку (cd .. — назад, cd — домой, cd - — в прошлую)',
    usage: 'cd [путь]\ncd ..  — на уровень выше (выше / не уходит)\ncd     — в домашнюю папку ~\ncd -   — в предыдущую папку',
    run(args) {
      if (args.length > 1) return { lines: [err('cd: слишком много аргументов')] };
      let target = args[0] ?? '~';
      if (target === '-') {
        if (!this.prevCwd) return { lines: [err('cd: предыдущей папки ещё нет')] };
        target = toPath(this.prevCwd);
      }
      const parts = this.path(target);
      try {
        this.vfs.enterDir(parts);
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        if (e.code === 'ELOCKED') return { lines: [err('cd: сундук заперт. Нужен код из трёх цифр: open 123'), line('Подсказка: cat ~/ayil/start.txt', 'muted')] };
        const out = [this.fsErr('cd', e, args[0] ?? '~')];
        if (e.code === 'ENOENT' && args[0] && !/^[/~]/.test(args[0])) out.push(...this.cdHint(args[0]));
        return { lines: out };
      }
      this.prevCwd = this.cwd;
      this.cwd = parts;
      return { lines: args[0] === '-' ? [line(toPath(parts))] : [] };
    },
  },

  pwd: {
    summary: 'где я сейчас',
    run() {
      return { lines: [line(toPath(this.cwd))] };
    },
  },

  cat: {
    summary: 'показать содержимое файла',
    usage: 'cat файл…',
    run(args) {
      if (args.length === 0) return { lines: [err('cat: какой файл показать? Например: cat readme.txt')] };
      const out = this.each('cat', args, (a) => {
        const parts = this.path(a);
        const content = this.vfs.read(parts);
        const node = this.vfs.nodeAt(parts);
        const res = lines(content.endsWith('\n') ? content.slice(0, -1) : content);
        if (node.questPart) res.push(...questProgress.call(this, node.questPart));
        return res;
      });
      return { lines: out };
    },
  },

  mkdir: {
    summary: 'создать папку (mkdir -p a/b/c — с родителями)',
    usage: 'mkdir [-p] папка…',
    run(args) {
      const { opts, rest } = flags(args, ['p']);
      if (rest.length === 0) return { lines: [err('mkdir: укажите имя папки')] };
      return { lines: this.each('mkdir', rest, (a) => this.vfs.mkdir(this.path(a), { parents: opts.has('p') })) };
    },
  },

  touch: {
    summary: 'создать пустой файл',
    usage: 'touch файл…\nЕсли файл уже есть — он не меняется.',
    run(args) {
      if (args.length === 0) return { lines: [err('touch: укажите имя файла')] };
      return { lines: this.each('touch', args, (a) => this.vfs.touch(this.path(a))) };
    },
  },

  echo: {
    summary: 'напечатать текст (echo текст > файл — записать в файл)',
    usage: 'echo текст…\necho "текст с  пробелами"\necho текст > файл   — записать\necho текст >> файл  — дописать',
    run(args) {
      return { lines: [line(args.join(' '))] };
    },
  },

  clear: {
    summary: 'очистить экран (или Ctrl+L)',
    run() {
      return { effects: { clear: true } };
    },
  },

  history: {
    summary: 'история команд (history -c — очистить)',
    run(args) {
      if (args[0] === '-c') {
        this.history.clear();
        return { lines: [line('История очищена.', 'muted')] };
      }
      const items = this.history.items;
      const width = String(items.length).length;
      return { lines: items.map((t, i) => line(`${String(i + 1).padStart(width)}  ${t}`)) };
    },
  },

  rm: {
    summary: 'удалить файл (rm -r — папку целиком)',
    usage: 'rm [-r] путь…\nВещи апы (сундук, системные файлы) удалить нельзя.',
    run(args) {
      const { opts, rest } = flags(args, ['r', 'f']);
      if (rest.length === 0) return { lines: [err('rm: что удалить?')] };
      if (rest.some((a) => this.path(a).length === 0)) {
        return { lines: [err('rm: корень удалять нельзя'), line('Апа: «Ты что, весь аил снести решил?»', 'muted')] };
      }
      return {
        lines: this.each('rm', rest, (a) => {
          const parts = this.path(a);
          const inside = parts.length <= this.cwd.length && parts.every((p, i) => this.cwd[i] === p);
          if (inside) throw new FsError('EINVAL', 'нельзя удалить папку, в которой вы стоите (сначала cd ..)');
          this.vfs.remove(parts, { recursive: opts.has('r') });
        }),
      };
    },
  },

  tree: {
    summary: 'дерево папок',
    run(args) {
      const { opts, rest } = flags(args, ['a']);
      const target = rest[0] ?? '.';
      try {
        const parts = this.path(target);
        const node = this.vfs.nodeAt(parts);
        if (node.type !== 'dir') return { lines: [line(target)] };
        if (node.locked) return { lines: [this.fsErr('tree', new FsError('ELOCKED', ''), target)] };
        return { lines: [line(target === '.' ? prettyPath(this.cwd) : target, 'dir'), ...treeLines(node, '', opts.has('a'))] };
      } catch (e) {
        if (!(e instanceof FsError)) throw e;
        return { lines: [this.fsErr('tree', e, target)] };
      }
    },
  },

  whoami: {
    summary: 'кто я',
    run() {
      return { lines: [line('гость — любимый внук(чка) апы')] };
    },
  },

  date: {
    summary: 'сегодняшняя дата',
    run() {
      const d = this.now();
      const h = d.getHours();
      const tip = h < 6 ? 'Почему не спишь?' : h < 12 ? 'Позавтракал?' : h < 18 ? 'Самое время для чая.' : 'Скоро ужин, не перебивай аппетит.';
      return { lines: [line(fmtDate(d)), line(`Апа: «${tip}»`, 'muted')] };
    },
  },

  theme: {
    summary: 'сменить тему: theme apa | retro | cyber',
    run(args) {
      if (!args[0]) return { lines: [line(`Тема: ${this.theme}. Доступны: ${THEMES.join(', ')}`), line('Пример: theme retro', 'muted')] };
      if (!THEMES.includes(args[0])) return { lines: [err(`theme: нет такой темы: ${args[0]} (есть: ${THEMES.join(', ')})`)] };
      this.theme = args[0];
      const words = { apa: 'Тёплая бабушкина тема. Уютно.', retro: 'Зелёный люминофор, как в 1985-м.', cyber: 'Неон включён. Апа надела тёмные очки.' };
      return { lines: [line(words[args[0]], 'accent')], effects: { theme: args[0] } };
    },
  },

  neofetch: {
    summary: 'сведения о системе',
    run() {
      const art = YURT.split('\n');
      const up = Math.max(1, Math.round((this.now() - this.startedAt) / 60000));
      const info = [
        'гость@апа',
        '─────────',
        'ОС: Апа-OS 1.0 (аил edition)',
        'Оболочка: апа-sh',
        `Тема: ${this.theme}`,
        `Работает: ${up} мин`,
        'Память: вся в голове у апы',
        'Чай: заварен ✓',
      ];
      const out = [];
      for (let i = 0; i < Math.max(art.length, info.length); i += 1) out.push(line(`${(art[i] ?? '').padEnd(20)}  ${info[i] ?? ''}`, 'art'));
      return { lines: out };
    },
  },

  reboot: {
    summary: 'перезагрузить (с анимацией)',
    run() {
      return { effects: { reboot: true } };
    },
  },

  reset: {
    summary: 'вернуть файлы и квест как было (reset --yes)',
    run(args) {
      if (args[0] !== '--yes') return { lines: [line('Все ваши файлы и прогресс квеста пропадут.', 'muted'), line('Если уверены, введите: reset --yes')] };
      const theme = this.theme;
      this.freshState();
      this.theme = theme;
      return { lines: [line('Готово: всё как в первый день. Апа подмела.', 'accent')] };
    },
  },

  // ---- характер ----
  fortune: {
    summary: 'мудрость дня',
    run() {
      const f = FORTUNES[Math.floor(this.random() * FORTUNES.length)];
      return { lines: [...lines(f.text, 'accent'), line(`  — ${f.from}`, 'muted')] };
    },
  },

  koysay: {
    summary: 'барашек скажет что угодно (как cowsay)',
    usage: 'koysay текст…  (без текста — скажет поговорку)',
    run(args) {
      const text = args.length ? args.join(' ') : FORTUNES[Math.floor(this.random() * FORTUNES.length)].text;
      return { lines: [...bubble(text).map((t) => line(t, 'art')), ...lines(SHEEP, 'art')] };
    },
  },

  chai: {
    summary: 'налить чаю',
    run() {
      const words = ['С молоком, как положено.', 'Третья пиала — самая вкусная.', 'Пей, пока горячий.', 'С боорсоками было бы лучше… (рецепт в сундуке)'];
      return { lines: [...lines(PIALA, 'art'), line(words[Math.floor(this.random() * words.length)], 'accent')] };
    },
  },

  coffee: {
    summary: 'кофе (спойлер: будет чай)',
    hidden: false,
    run() {
      const chai = COMMANDS.chai.run.call(this);
      return { lines: [line('Апа: «Кофе? В этом доме пьют чай.»', 'muted'), ...chai.lines] };
    },
  },

  hack: {
    summary: 'взломать… что-нибудь',
    run() {
      const anim = HACK_FRAMES.map(([text, delay]) => ({ text, delay, cls: text.startsWith('[') ? 'accent' : 'out' }));
      anim.push({ text: 'ДОСТУП ПОЛУЧЕН. Пароль соседа: 12345678', delay: 400, cls: 'accent' });
      anim.push({ text: 'Апа: «Он у него на холодильнике написан. Тоже мне, хакер.»', delay: 0, cls: 'muted' });
      return { effects: { anim } };
    },
  },

  quest: {
    summary: 'квест «Бабушкин сундук»: прогресс',
    run() {
      const q = this.quest;
      const out = [line('КВЕСТ «БАБУШКИН СУНДУК»', 'accent')];
      if (q.won) {
        out.push(line('★ Пройден! Рецепт боорсоков у тебя. Апа гордится.', 'accent'));
        out.push(line('Хочешь пройти заново? reset --yes', 'muted'));
        return { lines: out };
      }
      out.push(line(`Найдено цифр: ${q.found.length} из 3   ${[1, 2, 3].map((n) => (q.found.includes(n) ? '■' : '□')).join(' ')}`));
      out.push(line(q.opened ? 'Сундук: открыт — загляни внутрь (yurt/sunduk)' : 'Сундук: заперт'));
      if (q.found.length === 0) out.push(line('Начни с записки: cd ~/ayil, потом cat start.txt', 'muted'));
      else if (q.found.length < 3) out.push(line('Ищи дальше. Подсказки — в ~/ayil/start.txt', 'muted'));
      else if (!q.opened) out.push(line('Все цифры у тебя. Введи: open и три цифры по порядку.', 'muted'));
      return { lines: out };
    },
  },

  open: {
    summary: 'открыть сундук кодом: open 123',
    run(args) {
      const code = args.join('').replace(/\s+/g, '');
      if (!code) return { lines: [err('open: нужен код из трёх цифр, например: open 123')] };
      if (this.quest.opened) return { lines: [line('Сундук уже открыт. Загляни: cd ~/ayil/yurt/sunduk', 'muted')] };
      if (!/^\d{3}$/.test(code)) return { lines: [err('open: код — это ровно три цифры')] };
      this.quest.tries += 1;
      if (code !== QUEST_CODE) {
        const hints = ['Не подходит. Апа качает головой.', 'Опять не то. Может, ещё не все записки прочитал?', 'Сундук молчит. Подсказка: quest'];
        return { lines: [err(hints[Math.min(this.quest.tries - 1, hints.length - 1)])] };
      }
      this.quest.opened = true;
      const sunduk = this.vfs.nodeAt(resolve([], '/home/guest/ayil/yurt/sunduk'), { allowLocked: true });
      sunduk.locked = false;
      return {
        lines: [line('*щёлк* Сундук открылся!', 'accent'), line('Внутри что-то лежит: cd ~/ayil/yurt/sunduk, потом ls', 'muted')],
      };
    },
  },

  // ---- пасхалки (не показываются в help) ----
  sudo: {
    summary: 'стать администратором',
    hidden: true,
    run(args) {
      if (args[0] === 'rm') return { lines: [err('Апа: «Какой ещё sudo rm? Отойди от компьютера.»')] };
      return { lines: [err('Апа: «Какой ещё sudo? Здесь администратор — я. Сначала поешь.»')] };
    },
  },
  exit: {
    summary: 'выйти',
    hidden: true,
    run() {
      return { lines: [line('Апа: «Куда собрался? А чай?»', 'muted'), line('(вкладку можно просто закрыть — апа не обидится. Почти.)', 'muted')] };
    },
  },
  xyzzy: {
    summary: 'секрет',
    hidden: true,
    run() {
      return { lines: [line('Ничего не произошло.', 'muted'), line('…но апа одобрительно кивнула. Ты нашёл секретную команду из старой игры Colossal Cave.', 'accent')] };
    },
  },
  apa: {
    summary: 'позвать апу',
    hidden: true,
    run() {
      return { lines: [line('Апа: «Да, жаным? Поел? Позвони маме. И шапку надень.»', 'accent')] };
    },
  },
};

export const ALIASES = { cowsay: 'koysay', tea: 'chai', чай: 'chai', '?': 'help', dir: 'ls', cls: 'clear', ll: 'ls' };

function questProgress(part) {
  const q = this.quest;
  if (part === 'win') {
    if (!q.won) {
      q.won = true;
      return [line(''), line('★★★ ПОБЕДА! ★★★', 'accent')];
    }
    return [];
  }
  if (q.found.includes(part)) return [];
  q.found.push(part);
  q.found.sort();
  return [line(''), line(`[квест] Найдена цифра №${part}. Всего: ${q.found.length} из 3. (quest — прогресс)`, 'accent')];
}

/** Для тестов и автодополнения. */
export const commandNames = () => Object.keys(COMMANDS).filter((n) => !COMMANDS[n].hidden);
