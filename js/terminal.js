// Слой отображения. ВАЖНО: текст попадает на страницу только через textContent.
// Никакого innerHTML — поэтому `echo <script>alert(1)</script>` остаётся просто текстом.

const MAX_LINES = 1500;

export class TerminalView {
  constructor({ output, input, prompt, screen, doc = document }) {
    this.output = output;
    this.input = input;
    this.promptEl = prompt;
    this.screen = screen;
    this.doc = doc;
  }

  /** Одна строка вывода. cls: out | err | dir | muted | accent | art | options */
  print(text, cls = 'out') {
    const p = this.doc.createElement('p');
    p.className = `line ${cls}`;
    p.textContent = text; // ← единственный способ, которым текст попадает в DOM
    this.output.append(p);
    this.trim();
    this.scroll();
    return p;
  }

  printLines(lines) {
    for (const l of lines) this.print(l.text, l.cls);
  }

  /** Повторить введённую команду с приглашением: «гость@апа:~$ ls». */
  echoCommand(promptText, command) {
    const p = this.doc.createElement('p');
    p.className = 'line echo';
    const span = this.doc.createElement('span');
    span.className = 'p';
    span.textContent = promptText;
    p.append(span, this.doc.createTextNode(` ${command}`));
    this.output.append(p);
    this.trim();
    this.scroll();
  }

  setPrompt(text) {
    this.promptEl.textContent = text;
  }

  clear() {
    this.output.replaceChildren();
  }

  trim() {
    while (this.output.childElementCount > MAX_LINES) this.output.firstElementChild.remove();
  }

  scroll() {
    this.output.scrollTop = this.output.scrollHeight;
  }

  setBusy(busy) {
    this.input.disabled = busy;
    if (!busy) this.focus();
  }

  focus() {
    this.input.focus({ preventScroll: true });
  }
}

/**
 * Печатать кадры с задержками. Возвращает { done: Promise, skip() } — skip() досыпает всё сразу.
 * frames: [{ text, cls, delay }]
 */
export function playFrames(view, frames, { instant = false, setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  let i = 0;
  let timer = null;
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));
  const finish = () => {
    while (i < frames.length) {
      const f = frames[i++];
      view.print(f.text, f.cls);
    }
    resolveDone();
  };
  const step = () => {
    if (i >= frames.length) return resolveDone();
    const f = frames[i++];
    view.print(f.text, f.cls);
    timer = setTimer(step, f.delay ?? 0);
  };
  if (instant) finish();
  else step();
  return {
    done,
    skip() {
      if (timer) clearTimer(timer);
      finish();
    },
  };
}
