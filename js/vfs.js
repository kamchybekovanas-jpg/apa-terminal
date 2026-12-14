// Виртуальная файловая система: обычный JS-объект в памяти. Никаких настоящих файлов.
// Узел: { type: 'dir', children: { имя: узел } } | { type: 'file', content: 'текст' }
// Флаги: locked (папка заперта), readonly (файл нельзя менять), hidden-имена начинаются с точки.

export const HOME = '/home/guest';
export const MAX_NAME = 64;
export const MAX_FILE = 100_000; // символов в одном файле

export class FsError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code; // ENOENT | ENOTDIR | EISDIR | EEXIST | EINVAL | EACCES | ELOCKED | ENOTEMPTY
  }
}

export const dir = (children = {}, extra = {}) => ({ type: 'dir', children, ...extra });
export const file = (content = '', extra = {}) => ({ type: 'file', content, ...extra });

/**
 * Разобрать путь относительно текущей папки. Всегда возвращает массив частей абсолютного пути.
 * `..` в корне остаётся в корне — выйти «выше /» нельзя.
 * @param {string[]} cwd текущая папка как массив частей ([] — корень)
 * @param {string} path
 */
export function resolve(cwd, path) {
  const p = String(path ?? '');
  let parts;
  let rest = p;
  if (p === '~' || p.startsWith('~/')) {
    parts = HOME.split('/').filter(Boolean);
    rest = p.slice(1);
  } else if (p.startsWith('/')) {
    parts = [];
  } else {
    parts = [...cwd];
  }
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') {
      parts.pop(); // pop() на пустом массиве ничего не делает: корень остаётся корнем
      continue;
    }
    parts.push(seg);
  }
  return parts;
}

export const toPath = (parts) => `/${parts.join('/')}`;

/** Короткая запись для приглашения: /home/guest/notes → ~/notes */
export function prettyPath(parts) {
  const p = toPath(parts);
  if (p === HOME) return '~';
  if (p.startsWith(`${HOME}/`)) return `~${p.slice(HOME.length)}`;
  return p;
}

// __proto__ запрещён: присваивание children['__proto__'] = … подменило бы прототип объекта.
export function validName(name) {
  return typeof name === 'string' && name !== '' && name !== '.' && name !== '..' && name !== '__proto__' && !name.includes('/') && [...name].length <= MAX_NAME;
}

export class VFS {
  constructor(root) {
    this.root = root;
  }

  /** Найти узел по частям пути. Бросает FsError с понятным кодом. */
  nodeAt(parts, { allowLocked = false } = {}) {
    let node = this.root;
    for (let i = 0; i < parts.length; i += 1) {
      if (node.type !== 'dir') throw new FsError('ENOTDIR', `не папка: ${toPath(parts.slice(0, i))}`);
      if (node.locked && !allowLocked) throw new FsError('ELOCKED', `заперто: ${toPath(parts.slice(0, i))}`);
      const next = Object.hasOwn(node.children, parts[i]) ? node.children[parts[i]] : undefined;
      if (!next) throw new FsError('ENOENT', `нет такого файла или папки: ${toPath(parts.slice(0, i + 1))}`);
      node = next;
    }
    return node;
  }

  exists(parts) {
    try {
      this.nodeAt(parts, { allowLocked: true });
      return true;
    } catch {
      return false;
    }
  }

  /** Папка, куда можно войти (cd). */
  enterDir(parts) {
    const node = this.nodeAt(parts);
    if (node.type !== 'dir') throw new FsError('ENOTDIR', 'не папка');
    if (node.locked) throw new FsError('ELOCKED', 'заперто');
    return node;
  }

  /** Список содержимого: [{ name, type, node }], отсортирован, папки и файлы вперемешку по имени. */
  list(parts, { all = false } = {}) {
    const node = this.nodeAt(parts);
    if (node.type === 'file') return [{ name: parts[parts.length - 1], type: 'file', node, self: true }];
    if (node.locked) throw new FsError('ELOCKED', 'заперто');
    return Object.keys(node.children)
      .filter((n) => all || !n.startsWith('.'))
      .sort((a, b) => a.localeCompare(b, 'ru'))
      .map((name) => ({ name, type: node.children[name].type, node: node.children[name] }));
  }

  read(parts) {
    const node = this.nodeAt(parts);
    if (node.type === 'dir') throw new FsError('EISDIR', 'это папка');
    return node.content;
  }

  /** Родительская папка и имя для создания нового узла. */
  parentFor(parts) {
    if (parts.length === 0) throw new FsError('EEXIST', 'это корень');
    const name = parts[parts.length - 1];
    if (!validName(name)) throw new FsError('EINVAL', `недопустимое имя: ${name}`);
    const parentParts = parts.slice(0, -1);
    let parent;
    try {
      parent = this.nodeAt(parentParts);
    } catch (err) {
      if (err.code === 'ENOENT') throw new FsError('ENOENT', `нет папки: ${toPath(parentParts)}`);
      throw err;
    }
    if (parent.type !== 'dir') throw new FsError('ENOTDIR', `не папка: ${toPath(parentParts)}`);
    if (parent.locked) throw new FsError('ELOCKED', 'заперто');
    return { parent, name };
  }

  mkdir(parts, { parents = false } = {}) {
    if (parents) {
      for (let i = 1; i <= parts.length; i += 1) {
        const sub = parts.slice(0, i);
        if (this.exists(sub)) {
          const n = this.nodeAt(sub, { allowLocked: true });
          if (n.type !== 'dir') throw new FsError('ENOTDIR', `не папка: ${toPath(sub)}`);
          continue;
        }
        const { parent, name } = this.parentFor(sub);
        parent.children[name] = dir();
      }
      return;
    }
    const { parent, name } = this.parentFor(parts);
    if (Object.hasOwn(parent.children, name)) throw new FsError('EEXIST', `уже существует: ${toPath(parts)}`);
    parent.children[name] = dir();
  }

  /** touch: создать пустой файл; существующий файл или папку не трогать. */
  touch(parts) {
    const { parent, name } = this.parentFor(parts);
    if (!Object.hasOwn(parent.children, name)) parent.children[name] = file('');
  }

  /** Записать (append=false) или дописать текст в файл, создав его при необходимости. */
  write(parts, text, { append = false } = {}) {
    const { parent, name } = this.parentFor(parts);
    const existing = Object.hasOwn(parent.children, name) ? parent.children[name] : null;
    if (existing && existing.type === 'dir') throw new FsError('EISDIR', `это папка: ${toPath(parts)}`);
    if (existing && existing.readonly) throw new FsError('EACCES', 'только для чтения (это файл апы)');
    const content = append && existing ? existing.content + text : text;
    if (content.length > MAX_FILE) throw new FsError('EINVAL', 'файл слишком большой');
    if (existing) existing.content = content;
    else parent.children[name] = file(content);
  }

  remove(parts, { recursive = false } = {}) {
    if (parts.length === 0) throw new FsError('EACCES', 'корень удалять нельзя');
    const node = this.nodeAt(parts);
    const { parent, name } = this.parentFor(parts);
    if (node.readonly || node.locked) throw new FsError('EACCES', 'это трогать нельзя — вещь апы');
    if (node.type === 'dir' && Object.keys(node.children).length > 0 && !recursive) {
      throw new FsError('ENOTEMPTY', 'папка не пустая (нужен -r)');
    }
    if (node.type === 'dir' && recursive && containsProtected(node)) {
      throw new FsError('EACCES', 'внутри вещи апы — удалить нельзя');
    }
    delete parent.children[name];
  }

  toJSON() {
    return this.root;
  }
}

function containsProtected(node) {
  if (node.readonly || node.locked) return true;
  if (node.type !== 'dir') return false;
  return Object.values(node.children).some(containsProtected);
}

/** Проверка структуры при загрузке из localStorage: битые данные не должны ломать терминал. */
export function isValidTree(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 32) return false;
  if (node.type === 'file') return typeof node.content === 'string';
  if (node.type !== 'dir' || !node.children || typeof node.children !== 'object' || Array.isArray(node.children)) return false;
  return Object.entries(node.children).every(([name, child]) => validName(name) && isValidTree(child, depth + 1));
}
