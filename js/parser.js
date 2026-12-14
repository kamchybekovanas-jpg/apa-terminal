// Разбор строки ввода: строка → { argv, redirect } или { error }.
// Посимвольный автомат, состояния: обычное, внутри "…", внутри '…'.
// Ничего не выполняет и не трогает DOM — только превращает текст в слова.

export class ParseError extends Error {}

const SPACE = /[ \t\r\n]/;

/** Разбить строку на токены: { type: 'word', value } | { type: 'op', value: '>' | '>>' }. */
export function tokenize(input) {
  const s = String(input ?? '');
  const tokens = [];
  let word = '';
  let inWord = false; // есть ли начатое слово (нужно, чтобы не потерять пустое "")
  let i = 0;

  const flush = () => {
    if (inWord) tokens.push({ type: 'word', value: word });
    word = '';
    inWord = false;
  };

  while (i < s.length) {
    const ch = s[i];

    if (SPACE.test(ch)) {
      flush();
      i += 1;
      continue;
    }

    // > — перенаправление, только если с него начинается слово: `echo hi > f`, `echo hi >f`.
    // Внутри слова это обычный символ, поэтому `echo <b>жирный</b>` печатается целиком.
    if (ch === '>' && !inWord) {
      if (s[i + 1] === '>') {
        tokens.push({ type: 'op', value: '>>' });
        i += 2;
      } else {
        tokens.push({ type: 'op', value: '>' });
        i += 1;
      }
      continue;
    }

    if (ch === '"') {
      inWord = true;
      i += 1;
      let closed = false;
      while (i < s.length) {
        const c = s[i];
        if (c === '\\' && (s[i + 1] === '"' || s[i + 1] === '\\')) {
          word += s[i + 1];
          i += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          i += 1;
          break;
        }
        word += c;
        i += 1;
      }
      if (!closed) throw new ParseError('незакрытая кавычка "');
      continue;
    }

    if (ch === "'") {
      inWord = true;
      const end = s.indexOf("'", i + 1);
      if (end === -1) throw new ParseError("незакрытая кавычка '");
      word += s.slice(i + 1, end);
      i = end + 1;
      continue;
    }

    if (ch === '\\') {
      inWord = true;
      if (i + 1 < s.length) {
        word += s[i + 1];
        i += 2;
      } else {
        i += 1; // одинокий \ в конце строки просто игнорируем
      }
      continue;
    }

    inWord = true;
    word += ch;
    i += 1;
  }
  flush();
  return tokens;
}

/**
 * Полный разбор команды.
 * @returns {{ argv: string[], redirect: null | { op: '>' | '>>', target: string } }}
 * @throws {ParseError}
 */
export function parse(input) {
  const tokens = tokenize(input);
  const argv = [];
  let redirect = null;

  for (let i = 0; i < tokens.length; i += 1) {
    const t = tokens[i];
    if (t.type === 'word') {
      argv.push(t.value);
      continue;
    }
    // оператор перенаправления
    if (redirect) throw new ParseError('можно только одно перенаправление > или >>');
    const next = tokens[i + 1];
    if (!next || next.type !== 'word' || next.value === '') throw new ParseError(`после ${t.value} нужен файл`);
    redirect = { op: t.value, target: next.value };
    i += 1;
  }

  if (redirect && argv.length === 0) throw new ParseError(`перед ${redirect.op} нужна команда`);
  return { argv, redirect };
}

/** Безопасная обёртка: никогда не бросает, возвращает { error } вместо исключения. */
export function tryParse(input) {
  try {
    return parse(input);
  } catch (err) {
    if (err instanceof ParseError) return { error: err.message, argv: [], redirect: null };
    throw err;
  }
}

/** Обратная операция для автодополнения и истории: слово → безопасная для ввода форма. */
export function quoteArg(arg) {
  if (arg === '') return '""';
  if (/^[\p{L}\p{N}_./~+:@%,=-]+$/u.test(arg)) return arg;
  return `"${arg.replace(/(["\\])/g, '\\$1')}"`;
}
