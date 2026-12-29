import type { HTMLElement } from 'node-html-parser';

// Data-only selectors for TVBox HTML rules. No JavaScript, XPath extensions or remote evaluation.
const MAX_NODES = 1000;
const valueOf = (node: HTMLElement, field: string) =>
  field === 'text()' || field === '.' ? node.text.trim() : node.getAttribute(field.replace(/^@/, '')) || '';

function bounded(expression: string) {
  const selector = expression.trim();
  if (selector.length > 1024 || /^(?:js:|@js:|javascript:|<js>)/i.test(selector)) {
    throw new Error('此规则需要额外的脚本运行环境。');
  }
  return selector;
}

function position<T>(values: T[], index: number) {
  const item = values.at(index);
  return item === undefined ? [] : [item];
}

function predicate(nodes: HTMLElement[], condition: string): HTMLElement[] {
  const test = condition.trim();
  if (/^\d+$/.test(test)) return Number(test) ? position(nodes, Number(test) - 1) : [];
  if (test === 'last()') return nodes.slice(-1);
  const last = /^last\(\)\s*-\s*(\d+)$/.exec(test);
  if (last) return position(nodes, -1 - Number(last[1]));
  const rank = /^position\(\)\s*(=|!=|>=?|<=?)\s*(\d+)$/.exec(test);
  if (rank) return nodes.filter((_, index) => {
    const n = index + 1, limit = Number(rank[2]);
    switch (rank[1]) {
      case '=': return n === limit;
      case '!=': return n !== limit;
      case '<': return n < limit;
      case '>': return n > limit;
      case '<=': return n <= limit;
      default: return n >= limit;
    }
  });
  if (/\s+and\s+/.test(test)) return test.split(/\s+and\s+/).reduce(predicate, nodes);
  if (/\s+or\s+/.test(test)) {
    const matches = new Set(test.split(/\s+or\s+/).flatMap(part => predicate(nodes, part)));
    return nodes.filter(node => matches.has(node));
  }
  const negated = /^not\((.+)\)$/.exec(test);
  if (negated) {
    const excluded = new Set(predicate(nodes, negated[1]));
    return nodes.filter(node => !excluded.has(node));
  }
  if (/^@[\w:-]+$/.test(test)) return nodes.filter(node => node.hasAttribute(test.slice(1)));
  const exact = /^(@[\w:-]+|text\(\)|\.)\s*(!?=)\s*(['"])(.*?)\3$/.exec(test);
  if (exact) return nodes.filter(node => (valueOf(node, exact[1]) === exact[4]) === (exact[2] === '='));
  const call = /^(contains|starts-with)\(\s*(@[\w:-]+|text\(\)|\.)\s*,\s*(['"])(.*?)\3\s*\)$/.exec(test);
  if (call) return nodes.filter(node => {
    const value = valueOf(node, call[2]);
    return call[1] === 'contains' ? value.includes(call[4]) : value.startsWith(call[4]);
  });
  throw new Error('尚不支持这条 XPath 条件。');
}

function xpathNodes(root: HTMLElement, rule: string) {
  const paths = rule.split(/\s*\|\s*(?=\.?\/)/);
  const results = new Set<HTMLElement>();
  for (const path of paths) {
    let rest = path.trim().replace(/^\.(?=\/|$)/, '');
    let nodes = [root];
    let depth = 0;
    while (rest) {
      if (++depth > 36) throw new Error('XPath 路径过深。');
      const step = /^(\/\/?)?(?:child::|descendant::)?([\w:-]+|\*)((?:\[(?:[^\]'"]|'[^']*'|"[^"]*")+\])*)/.exec(rest);
      if (!step) throw new Error('尚不支持这条 XPath 路径。');
      rest = rest.slice(step[0].length);
      const deep = step[1] === '//' || step[0].includes('descendant::');
      const name = step[2].toLowerCase();
      const tests = [...step[3].matchAll(/\[((?:[^\]'"]|'[^']*'|"[^"]*")+)\]/g)].map(m => m[1]);
      const next = new Set<HTMLElement>();
      for (const node of nodes) {
        const children = deep ? node.querySelectorAll(name) :
          node.children.filter(child => name === '*' || child.rawTagName.toLowerCase() === name);
        for (const child of tests.reduce(predicate, children)) {
          next.add(child);
          if (next.size >= MAX_NODES) break;
        }
        if (next.size >= MAX_NODES) break;
      }
      nodes = Array.from(next);
    }
    for (const node of nodes) results.add(node);
    if (results.size >= MAX_NODES) break;
  }
  return Array.from(results).slice(0, MAX_NODES);
}

function cssPart(node: HTMLElement, part: string): HTMLElement[] {
  const indexed = /(?::(?:eq|nth)\(\s*(-?\d+)\s*\)|,\s*(-?\d+))$/.exec(part);
  const selector = indexed ? part.slice(0, indexed.index).trim() : part;
  const [main, ...exclude] = selector.split(/!(?=[.#\w])/);
  const tag = main.toLowerCase();
  let matched: HTMLElement[];
  try {
    matched = !main || main === ':scope' || tag === node.rawTagName?.toLowerCase()
      ? [node] : node.querySelectorAll(main);
    if (exclude.length) matched = matched.filter(item => !exclude.some(s =>
      s.startsWith('.') ? item.classList.contains(s.slice(1)) :
        s.startsWith('#') ? item.id === s.slice(1) : item.rawTagName?.toLowerCase() === s.toLowerCase()));
  } catch {
    throw new Error('无法解析此 CSS 选择器。');
  }
  return indexed ? position(matched, Number(indexed[1] ?? indexed[2])) : matched.slice(0, MAX_NODES);
}

export function selectNodes(root: HTMLElement, expression: string, xpath = false): HTMLElement[] {
  const rule = bounded(expression);
  if (!rule || rule === '.') return [root];
  if (xpath && /^(?:\.?\/|descendant::|child::)/.test(rule)) return xpathNodes(root, rule);
  let nodes = [root];
  const parts = rule.split('&&').map(selector => selector.trim()).filter(Boolean);
  if (parts.length > 32) throw new Error('CSS 选择器层级过多。');
  for (const part of parts) {
    const next = new Set<HTMLElement>();
    for (const node of nodes) {
      for (const child of cssPart(node, part)) next.add(child);
      if (next.size >= MAX_NODES) break;
    }
    nodes = [...next].slice(0, MAX_NODES);
  }
  return nodes;
}

export function captureValue(value: string, pattern: string) {
  if (!value || !pattern) return value;
  // The regular expressions in these rules are intended for short ids or labels.
  if (pattern.length > 200 || /\\[1-9]|\(\?|(?:\+|\*|\})[^)]*\)\s*[*+{]/.test(pattern)) {
    throw new Error('提取表达式过于复杂。');
  }
  let result: RegExpExecArray | null;
  try { result = new RegExp(pattern).exec(value.slice(0, 2048)); }
  catch { throw new Error('提取表达式无效。'); }
  return (result?.[1] ?? result?.[0] ?? '').trim();
}

export function selectText(root: HTMLElement, expression: string, xpath = false): string {
  let rule = bounded(expression);
  if (!rule) return '';
  if (xpath && /^(normalize-space|string)\(.*\)$/.test(rule)) {
    rule = rule.slice(rule.indexOf('(') + 1, -1);
  }
  const attr = xpath ? /(?:^|\/)(@[\w:-]+|text\(\))$/.exec(rule) :
    /(?:^|&&)(text|owntext|html|outerhtml|[\w:-]+)$/i.exec(rule);
  const direct = attr && (xpath || attr.index > 0 || /^(?:text|owntext|html|href|src|alt|title|data-[\w-]+)$/i.test(attr[1]));
  const name = direct ? attr[1].replace(/^@/,'') : 'Text';
  const path = direct ? rule.slice(0, attr.index) : rule;
  const node = path ? selectNodes(root, path, xpath)[0] : root;
  if (!node) return '';
  switch (name.toLowerCase()) {
    case 'html': return node.innerHTML.trim();
    case 'outerhtml': return node.toString().trim();
    case 'owntext': return node.childNodes.filter(child => child.nodeType === 3).map(child => child.text).join('').trim();
    case 'text':
    case 'text()': return node.text.replace(/\s+/g, ' ').trim();
    default: return node.getAttribute(name)?.trim() || '';
  }
}

export function jsonField(input: unknown, path: string): unknown {
  let value = input;
  for (const key of path.replace(/^(?:json:)?\$\.?/i,'').replace(/\[(\d+)\]/g,'.$1').split('.').filter(Boolean)) {
    if (typeof value !== 'object' || !value || !Object.hasOwn(value,key)) return undefined;
    value = (value as Record<string, unknown>)[key];
  }
  return value;
}
