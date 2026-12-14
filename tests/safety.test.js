// Безопасность вывода: в коде нет способов вставить HTML, вывод идёт только текстом.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { TerminalView, playFrames } from '../js/terminal.js';

const SOURCES = readdirSync(new URL('../js/', import.meta.url)).filter((f) => f.endsWith('.js'));

test('в исходниках нет innerHTML, insertAdjacentHTML, document.write, eval, new Function', () => {
  const banned = /\.(inner|outer)HTML\b|insertAdjacentHTML|document\.write|\beval\s*\(|new\s+Function\s*\(|setTimeout\s*\(\s*['"`]/;
  for (const f of SOURCES) {
    const code = readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    assert.doesNotMatch(code, banned, f);
  }
});

test('нет сети и настоящих команд: fetch, XMLHttpRequest, WebSocket, child_process', () => {
  for (const f of SOURCES) {
    const code = readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /\bfetch\s*\(|XMLHttpRequest|WebSocket|child_process|[^.\w]exec\s*\(/, f);
  }
});

test('index.html запрещает чужие скрипты политикой CSP', () => {
  const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /script-src 'self'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
});

// Минимальный «DOM»: элемент хранит textContent как есть и никогда не разбирает HTML.
function fakeDom() {
  const make = (tag) => ({
    tag,
    className: '',
    textContent: '',
    children: [],
    append(...nodes) {
      this.children.push(...nodes);
    },
  });
  const output = make('div');
  Object.defineProperties(output, {
    childElementCount: { get() { return this.children.length; } },
    firstElementChild: { get() { const o = this; return { remove: () => o.children.shift() }; } },
  });
  output.replaceChildren = function replaceChildren() { this.children = []; };
  output.scrollTop = 0;
  output.scrollHeight = 0;
  const doc = { createElement: make, createTextNode: (t) => ({ tag: '#text', textContent: t }) };
  return { doc, output };
}

test('TerminalView.print кладёт <script> как текст, без дочерних элементов', () => {
  const { doc, output } = fakeDom();
  const view = new TerminalView({ output, input: {}, prompt: {}, screen: {}, doc });
  const payload = '<script>alert(1)</script><img src=x onerror=alert(1)>';
  view.print(payload, 'out');
  view.echoCommand('гость@апа:~$', `echo ${payload}`);
  assert.equal(output.children[0].textContent, payload);
  assert.equal(output.children[0].children.length, 0);
  assert.equal(output.children[1].children[1].tag, '#text');
  assert.equal(output.children[1].children[1].textContent, ` echo ${payload}`);
});

test('playFrames печатает все кадры и умеет пропускать анимацию', async () => {
  const { doc, output } = fakeDom();
  const view = new TerminalView({ output, input: {}, prompt: {}, screen: {}, doc });
  const timers = [];
  const anim = playFrames(view, [{ text: 'a', delay: 1000 }, { text: 'b', delay: 1000 }, { text: 'c' }], {
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => {},
  });
  assert.equal(output.children.length, 1);
  anim.skip();
  await anim.done;
  assert.deepEqual(output.children.map((c) => c.textContent), ['a', 'b', 'c']);
});
