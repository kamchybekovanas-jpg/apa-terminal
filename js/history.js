// История команд. Хранилище передаётся снаружи (localStorage в браузере, Map в тестах),
// поэтому модуль чистый и тестируется в Node.

export const HISTORY_KEY = 'apa-terminal:history';
export const HISTORY_MAX = 200;

/** Обёртка над localStorage, которая не падает в приватном режиме или при переполнении. */
export function safeStorage(storage) {
  return {
    get(key) {
      try {
        return storage?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        storage?.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
    remove(key) {
      try {
        storage?.removeItem(key);
      } catch {
        /* нет хранилища — нечего удалять */
      }
    },
  };
}

export class History {
  constructor(store, { key = HISTORY_KEY, max = HISTORY_MAX } = {}) {
    this.store = store;
    this.key = key;
    this.max = max;
    this.items = this.load();
    this.resetCursor();
  }

  load() {
    const raw = this.store?.get(this.key);
    if (!raw) return [];
    try {
      const data = JSON.parse(raw);
      return Array.isArray(data) ? data.filter((x) => typeof x === 'string' && x.trim() !== '').slice(-this.max) : [];
    } catch {
      return []; // битые данные — начинаем с чистой истории, а не падаем
    }
  }

  save() {
    this.store?.set(this.key, JSON.stringify(this.items));
  }

  /** Добавить команду. Пустые и повтор предыдущей не записываются. Возвращает true, если записано. */
  add(line) {
    const text = String(line ?? '');
    let added = false;
    if (text.trim() !== '' && this.items[this.items.length - 1] !== text) {
      this.items.push(text);
      if (this.items.length > this.max) this.items.splice(0, this.items.length - this.max);
      this.save();
      added = true;
    }
    this.resetCursor(); // после push: курсор встаёт «за последней», и ↑ сразу даёт её
    return added;
  }

  clear() {
    this.items = [];
    this.resetCursor();
    this.save();
  }

  resetCursor() {
    this.cursor = this.items.length; // «после последней» — место для новой строки
    this.draft = null;
  }

  /** ↑: предыдущая команда. current — то, что сейчас набрано (сохраняется как черновик). */
  prev(current) {
    if (this.items.length === 0) return current;
    if (this.cursor === this.items.length) this.draft = current;
    if (this.cursor > 0) this.cursor -= 1;
    return this.items[this.cursor];
  }

  /** ↓: следующая команда; после последней возвращается недописанный черновик. */
  next(current) {
    if (this.cursor >= this.items.length) return current;
    this.cursor += 1;
    if (this.cursor === this.items.length) {
      const d = this.draft ?? '';
      this.draft = null;
      return d;
    }
    return this.items[this.cursor];
  }
}
