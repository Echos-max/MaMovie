// A small HTML-only compatibility layer. It does not load external entities,
// evaluate expressions as Python or claim support for the full XPath language.
export const pythonHtml = String.raw`
from html.parser import HTMLParser as _HtmlParser
from xml.etree import ElementTree as _ET

class _HtmlNode(_ET.Element):
    def text_content(self):
        return ''.join(self.itertext())
    def xpath(self, selector, **kwargs):
        return _xpath(self, str(selector).strip())
    def getparent(self):
        return getattr(self, '_parent', None)
    def getchildren(self):
        return list(self)

class _DocumentParser(_HtmlParser):
    void = set('area base br col embed hr img input link meta param source track wbr'.split())
    auto_close = set('li dt dd option tr th td p'.split())
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = [_HtmlNode('document')]
        self.count = 0
    def handle_starttag(self, name, attrs):
        self.count += 1
        if self.count > 50000 or len(self.stack) > 192:
            raise ValueError('HTML document is too complex')
        if name in self.auto_close and self.stack[-1].tag == name:
            self.stack.pop()
        node = _HtmlNode(name, {k:v or '' for k,v in attrs})
        parent = self.stack[-1]
        node._parent = parent
        parent.append(node)
        if name not in self.void:
            self.stack.append(node)
    def handle_endtag(self, name):
        for i in range(len(self.stack)-1,0,-1):
            if self.stack[i].tag == name:
                del self.stack[i:]
                break
    def handle_startendtag(self, name, attrs):
        self.handle_starttag(name,attrs)
        if name not in self.void: self.handle_endtag(name)
    def handle_data(self, data):
        node = self.stack[-1]
        if len(node): node[-1].tail = (node[-1].tail or '') + data
        else: node.text = (node.text or '') + data

def _html_document(value, *args, **kwargs):
    if value is None: return None
    if isinstance(value, (bytes, bytearray)): value = value.decode('utf-8','replace')
    if len(value) > 6 * 1024 * 1024: raise ValueError('HTML exceeds 6 MiB')
    parser = _DocumentParser()
    parser.feed(str(value))
    parser.close()
    root = parser.stack[0]
    return root[0] if len(root) == 1 and root[0].tag == 'html' else root

def _xpath_split(expr, word):
    parts, quote, start, level = [], '', 0, 0
    for i,c in enumerate(expr):
        if quote:
            if quote == c: quote = ''
        elif c in ('"',"'"): quote = c
        elif c in '([': level += 1
        elif c in ')]': level -= 1
        elif not level and expr.startswith(word,i):
            parts.append(expr[start:i].strip())
            start = i + len(word)
    parts.append(expr[start:].strip())
    return parts

def _step_match(node, test):
    for word in (' or ', ' and '):
        parts = _xpath_split(test, word) if word in test else []
        if len(parts)>1:
            checks = (_step_match(node,part) for part in parts)
            return any(checks) if 'or' in word else all(checks)
    if test.startswith('not(') and test.endswith(')'):
        return not _step_match(node,test[4:-1].strip())
    presence = re.fullmatch(r'@([\w:-]+)',test)
    if presence: return presence[1] in node.attrib
    equals = re.fullmatch(r"""(@[\w:-]+|text\(\)|\.)\s*(!?=)\s*(['"])(.*?)\3""",test)
    fn = re.fullmatch(r"""(contains|starts-with|ends-with)\(\s*(@[\w:-]+|text\(\)|\.)\s*,\s*(['"])(.*?)\3\s*\)""",test)
    if not equals and not fn: raise ValueError('Unsupported XPath predicate: ' + test[:80])
    field = equals[1] if equals else fn[2]
    value = node.get(field[1:]) if field.startswith('@') else node.text_content() if field == '.' else node.text
    if value is None: return False
    if equals: return (value == equals[4]) == (equals[2] == '=')
    if fn[1] == 'contains': return fn[4] in value
    return value.startswith(fn[4]) if fn[1] == 'starts-with' else value.endswith(fn[4])

def _query_steps(expr):
    start, bracket, quote = 0, 0, ''
    deep = False
    for i,c in enumerate(expr):
        if quote:
            if c == quote: quote = ''
        elif c in ('"', "'"): quote = c
        elif c == '[': bracket += 1
        elif c == ']': bracket -= 1
        elif c == '/' and not bracket:
            if i > start: yield deep, expr[start:i]
            deep = i > 0 and expr[i-1] == '/'
            start = i + 1
    if start < len(expr): yield deep, expr[start:]

def _xpath(root, expr):
    if len(expr) > 1024: raise ValueError('XPath too long')
    scalar = re.fullmatch(r'(string|normalize-space|count)\((.*)\)', expr, re.S)
    if scalar:
        values = _xpath(root, scalar[2].strip() or '.')
        if scalar[1] == 'count': return len(values)
        val = values if isinstance(values,str) else values[0] if values else ''
        result = val.text_content() if isinstance(val,_HtmlNode) else str(val)
        return ' '.join(result.split()) if scalar[1] == 'normalize-space' else result
    group = re.fullmatch(r'\((.*)\)\[(\d+|last\(\))\](.*)',expr)
    if group:
        nodes = _xpath(root,group[1])
        index = len(nodes)-1 if group[2]=='last()' else int(group[2])-1
        if index < 0 or index >= len(nodes): return []
        return _xpath(nodes[index],'.'+group[3]) if group[3] else [nodes[index]]
    parts = _xpath_split(expr,'|') if '|' in expr else []
    if len(parts)>1: return [v for part in parts for v in _xpath(root,part)]
    if expr.startswith('/'):
        while root.getparent() is not None: root = root.getparent()
    nodes = [root]
    effort = 0
    for deep, step in _query_steps(expr):
        if step == '.': continue
        if step == '..':
            nodes = list(dict.fromkeys(n.getparent() for n in nodes if n.getparent() is not None))
            continue
        found = []
        attr = step.startswith('@')
        texts = step == 'text()'
        tag = step.split('[',1)[0]
        tests = re.findall(r'\[([^\]]+)\]',step)
        for parent in nodes:
            if texts and deep:
                for part in parent.itertext():
                    effort += 1
                    if effort > 300000: raise ValueError('XPath too complex')
                    found.append(part)
                continue
            if texts or attr:
                for elem in parent.iter() if deep else (parent,):
                    if attr and step[1:] in elem.attrib: found.append(elem.get(step[1:]))
                    if texts:
                        if elem.text: found.append(elem.text)
                        for child in elem:
                            if child.tail: found.append(child.tail)
                    effort += 1
                    if effort > 300000: raise ValueError('XPath too complex')
                continue
            candidates = []
            for node in parent.iter() if deep else parent:
                effort += 1
                if effort > 300000: raise ValueError('XPath too complex')
                if node is parent: continue
                if tag == '*' or node.tag == tag: candidates.append(node)
            for test in tests:
                test = test.strip()
                if test.isdigit() or test == 'last()':
                    index = len(candidates)-1 if test == 'last()' else int(test)-1
                    candidates = candidates[index:index+1] if index >= 0 else []
                else: candidates = [n for n in candidates if _step_match(n,test)]
            found.extend(candidates)
        nodes = found
        if attr or texts: return nodes
    return nodes

_lxml = types.ModuleType('lxml')
_lxml.__path__ = []
_lxml.etree = types.ModuleType('lxml.etree')
_lxml.html = types.ModuleType('lxml.html')
_lxml.html.fromstring = _html_document
_lxml.html.document_fromstring = _html_document
_lxml.etree.HTML = _html_document
_lxml.etree.HTMLParser = _DocumentParser
_lxml.etree._Element = _HtmlNode
_lxml.etree.tostring = _ET.tostring
for _module in (_lxml, _lxml.etree, _lxml.html):
    _marco_modules[_module.__name__] = sys.modules.get(_module.__name__)
    sys.modules[_module.__name__] = _module
`;
