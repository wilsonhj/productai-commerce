import assert from 'node:assert/strict';
import test from 'node:test';
import { renderLandedCosts } from '../src/reader/landed-costs.js';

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

function page(t: { after(fn: () => void): void }) {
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

const pair = { key: 'us|jp', homeMarket: 'US', foreignMarket: 'JP', homeCurrency: 'USD', foreignCurrency: 'JPY',
  homeCents: 250000, foreignCents: 30000000, convertedCents: 200000, homeLabel: 'US', foreignLabel: 'JP' };

test('a new rate for the same offers keeps entered charges, recalculates the totals and asks for a recheck', t => {
  const { root, input, type, result, press } = page(t);
  renderLandedCosts(root, pair, pair.key);
  type('import-fx', '3');
  type('import-shipping', '20');
  press('Set blank charges to zero');
  assert.match(result(), /USD\s420\.00 lower/);
  assert.doesNotMatch(root.text, /rate changed/);
  renderLandedCosts(root, { ...pair, convertedCents: 187500 }, pair.key);
  assert.equal(input('import-shipping').value, '20');
  assert.match(result(), /USD\s548\.75 lower/);
  assert.match(root.text, /The rate changed\. Recheck tax, duty and fees/);
});

test('charges are forgotten once either offer changes, even if the same offers return', t => {
  const { root, input, type } = page(t);
  renderLandedCosts(root, pair, pair.key);
  type('import-shipping', '20');
  renderLandedCosts(root, null, 'us|gb');
  assert.equal(root.hidden, true);
  renderLandedCosts(root, pair, pair.key);
  assert.equal(input('import-shipping').value, '');
  // A rate refresh that briefly withdraws the same pair keeps them.
  type('import-shipping', '20');
  renderLandedCosts(root, null, pair.key);
  renderLandedCosts(root, pair, pair.key);
  assert.equal(input('import-shipping').value, '20');
  // A different price arriving directly, with no withdrawal in between, also starts blank.
  renderLandedCosts(root, { ...pair, key: 'us|jp|310000', foreignCents: 31000000, convertedCents: 206667 }, 'us|jp|310000');
  assert.equal(input('import-shipping').value, '');
});

test('blank-to-zero fills whitespace too, and a bad percentage is not described as a currency amount', t => {
  const { root, input, type, result, press } = page(t);
  renderLandedCosts(root, { ...pair, homeCurrency: 'JPY', foreignCurrency: 'USD', homeCents: 37500000 }, pair.key);
  type('import-shipping', '   ');
  press('Set blank charges to zero');
  assert.equal(input('import-shipping').value, '0');
  type('import-fx', '2.5.0');
  assert.match(result(), /percentages from 0 to 100/);
  assert.doesNotMatch(result(), /whole yen/);
});

test('the worksheet shows each reader state: unknown charges, invalid entries and a completed estimate, and moves back', t => {
  const { root, input, type, result, press } = page(t);
  renderLandedCosts(root, pair, pair.key);
  const totals = () => [...root.walk()].find(node => node.tagName === 'th' && node.textContent === 'Estimated total')!;
  const cells = () => [...root.walk()].filter(node => node.tagName === 'td' && /Incomplete|USD/.test(node.textContent)).map(node => node.textContent.replace(/\s/g, ' '));
  assert.ok(totals());
  assert.match(result(), /^ ?9 charges still unknown\.$/);
  assert.deepEqual(cells().slice(-2), ['Incomplete', 'Incomplete']);
  // An invalid amount is marked on its field and named in the status, and withholds the import total.
  type('import-shipping', '12.345');
  assert.equal(input('import-shipping').attributes['aria-invalid'], 'true');
  assert.equal(input('local-shipping').attributes['aria-invalid'], 'false');
  assert.match(result(), /Check the highlighted charges\. Enter amounts with up to two decimal places/);
  assert.doesNotMatch(result(), /percentages/);
  // Correcting it clears the mark; completing every charge shows both totals and the comparison.
  type('import-shipping', '20');
  assert.equal(input('import-shipping').attributes['aria-invalid'], 'false');
  type('import-fx', '3');
  press('Set blank charges to zero');
  assert.deepEqual(cells().slice(-2), ['USD 2,500.00', 'USD 2,080.00']);
  assert.match(result(), /The import estimate is USD\s420\.00 lower\..*break even when all extra charges on the second item total USD\s500\.00/);
  // Blanking one charge returns that side to Incomplete and the status to the count.
  type('import-duty', '');
  assert.deepEqual(cells().slice(-2), ['USD 2,500.00', 'Incomplete']);
  assert.match(result(), /^ ?1 charge still unknown\.$/);
});
