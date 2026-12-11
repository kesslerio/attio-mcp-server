import { Script, createContext } from 'node:vm';

class StubElement {
  children: StubElement[] = [];
  style: Record<string, string> = {};
  className = '';
  href = '';
  private text = '';
  private attributes: Record<string, string> = {};
  private listeners: Record<string, Array<() => void>> = {};
  classList = {
    add: (name: string) => {
      this.className += ` ${name}`;
    },
    remove: (name: string) => {
      this.className = this.className
        .split(' ')
        .filter((c) => c !== name)
        .join(' ');
    },
    contains: (name: string) => this.className.split(' ').includes(name),
  };
  constructor(public tagName: string) {}
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
  set textContent(value: string) {
    this.text = String(value);
    this.children = [];
  }
  get firstChild() {
    return this.children[0];
  }
  appendChild(child: StubElement) {
    this.children.push(child);
    return child;
  }
  removeChild(child: StubElement) {
    this.children.splice(this.children.indexOf(child), 1);
    return child;
  }
  setAttribute(key: string, value: string) {
    this.attributes[key] = String(value);
  }
  getAttribute(key: string) {
    return this.attributes[key] ?? null;
  }
  addEventListener(type: string, listener: () => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  click() {
    this.listeners.click?.forEach((fn) => fn());
  }
  descendants(): StubElement[] {
    return this.children.flatMap((c) => [c, ...c.descendants()]);
  }
}

export function loadCard(html: string) {
  const root = new StubElement('div');
  const documentElement = new StubElement('html');
  const posted: Array<Record<string, unknown>> = [];
  const listeners: Array<(event: { data: unknown }) => void> = [];
  const postMessage = (message: Record<string, unknown>) => {
    posted.push(message);
  };
  const window = {
    parent: { postMessage },
    postMessage,
    addEventListener: (
      _type: string,
      fn: (event: { data: unknown }) => void
    ) => {
      listeners.push(fn);
    },
  };
  const context = createContext({
    window,
    document: {
      documentElement,
      getElementById: (id: string) => (id === 'root' ? root : null),
      createElement: (tag: string) => new StubElement(tag),
      createElementNS: (_ns: string, tag: string) => new StubElement(tag),
      createTextNode: (text: string) => {
        const node = new StubElement('#text');
        node.textContent = text;
        return node;
      },
    },
    navigator: {},
    setTimeout,
  });
  for (const match of html.matchAll(
    /<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi
  )) {
    new Script(match[1]).runInContext(context);
  }
  return {
    root,
    documentElement,
    posted,
    send: (data: unknown) => listeners.forEach((fn) => fn({ data })),
  };
}
