// The smallest document the worksheet needs: elements with children, text, attributes and table rows.
class Node {
  children: Node[] = [];
  attributes: Record<string, string> = {};
  own = '';
  // As in a real document, setting text replaces an element's children.
  get textContent(): string { return this.own; }
  set textContent(value: string) { this.own = value; this.children = []; }
  className = '';
  hidden = false;
  value = '';
  name = '';
  oninput?: () => void;
  onclick?: () => void;
  [key: string]: unknown;
  tagName: string;
  constructor(tagName: string) { this.tagName = tagName; }
  append(...nodes: Node[]) { this.children.push(...nodes); }
  replaceChildren(...nodes: Node[]) { this.own = ''; this.children = nodes; }
  setAttribute(name: string, value: string) { this.attributes[name] = value; }
  createTHead() { const node = new Node('thead'); this.append(node); return node; }
  createTBody() { const node = new Node('tbody'); this.append(node); return node; }
  insertRow() { const node = new Node('tr'); this.append(node); return node; }
  insertCell() { const node = new Node('td'); this.append(node); return node; }
  *walk(): Generator<Node> { yield this; for (const child of this.children) yield* child.walk(); }
  get text(): string { return [this.textContent, ...this.children.map(child => child.text)].join(' '); }
}

export function page(t: { after(fn: () => void): void }) {
  Object.assign(globalThis, { document: { createElement: (tag: string) => new Node(tag) } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'document'); });
  const root = new Node('section');
  root.hidden = true;
  const input = (name: string) => [...root.walk()].find(node => node.tagName === 'input' && node.name === name)!;
  const type = (name: string, value: string) => { const field = input(name); field.value = value; field.oninput!(); };
  const result = () => [...root.walk()].find(node => node.className === 'landed-result')!.text;
  const press = (label: string) => [...root.walk()].find(node => node.tagName === 'button' && node.textContent === label)!.onclick!();
  return { root, input, type, result, press };
}

export const pair = { key: 'us|jp', homeMarket: 'US', foreignMarket: 'JP', homeCurrency: 'USD', foreignCurrency: 'JPY',
  homeCents: 250000, foreignCents: 30000000, convertedCents: 200000, homeLabel: 'US', foreignLabel: 'JP' };
