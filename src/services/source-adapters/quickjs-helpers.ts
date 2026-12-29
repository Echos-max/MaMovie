// QuickJS-NG has no browser URL or Base64 globals.
export const quickJSHelpers = String.raw`
(function () {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function encode(text) {
    let result = '', n = 0, bits = 0;
    for (const char of String(text)) {
      n = (n << 8) | (char.charCodeAt(0) & 255);
      bits += 8;
      while (bits >= 6) { bits -= 6; result += alphabet[(n >>> bits) & 63]; }
    }
    if (bits) result += alphabet[(n << (6 - bits)) & 63];
    return result.padEnd(Math.ceil(result.length / 4) * 4, '=');
  }
  function decode(text) {
    let result = '', n = 0, bits = 0;
    for (const char of String(text).replace(/\s|=/g, '')) {
      const v = alphabet.indexOf(char);
      if (v < 0) throw new Error('Invalid base64');
      n = (n << 6) | v;
      bits += 6;
      if (bits >= 8) { bits -= 8; result += String.fromCharCode((n >>> bits) & 255); }
    }
    return result;
  }
  globalThis.btoa = encode;
  globalThis.atob = decode;
  globalThis.base64Encode = value => encode(encodeURIComponent(String(value)).replace(/%([\da-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex,16))));
  globalThis.base64Decode = value => decodeURIComponent(Array.from(decode(value), c => '%' + c.charCodeAt(0).toString(16).padStart(2,'0')).join(''));
  globalThis.joinUrl = (parent, child) => {
    const base = String(parent).split('#')[0];
    const relative = String(child);
    if (/^https?:\/\//i.test(relative)) return relative;
    const origin = base.match(/^(https?:)\/\/[^/?#]+/i);
    if (!origin) throw new Error('Invalid base URL');
    if (relative.startsWith('//')) return origin[1] + relative;
    if (relative.startsWith('?')) return base.split('?')[0] + relative;
    if (!relative || relative.startsWith('#')) return base + relative;
    const path = base.slice(origin[0].length).split('?')[0] || '/';
    const raw = relative.startsWith('/') ? relative : path.slice(0, path.lastIndexOf('/') + 1) + relative;
    const suffix = raw.match(/[?#].*$/);
    const parts = [];
    for (const part of raw.split(/[?#]/)[0].slice(1).split('/')) {
      if (part === '..') parts.pop();
      else if (part !== '.') parts.push(part);
    }
    return origin[0] + '/' + parts.join('/') + (suffix ? suffix[0] : '');
  };

  const utf8 = value => Uint8Array.from(unescape(encodeURIComponent(String(value))), c => c.charCodeAt(0));
  const latin = bytes => { let s=''; for(let i=0;i<bytes.length;i+=8192) s+=String.fromCharCode(...bytes.subarray(i,i+8192)); return s; };
  const bytesOf = value => ArrayBuffer.isView(value) ? new Uint8Array(value.buffer,value.byteOffset,value.byteLength) : new Uint8Array(value || []);
  const from64 = value => Uint8Array.from(decode(String(value).replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  globalThis.TextEncoder ||= class { get encoding(){return 'utf-8';} encode(value=''){return utf8(value);} };
  globalThis.TextDecoder ||= class {
    constructor(encoding='utf-8'){this.encoding=String(encoding).toLowerCase();}
    decode(value){const bytes=bytesOf(value); if (/^(latin1|iso-8859-1|ascii|binary)$/.test(this.encoding)) return latin(bytes);
      if (!/^utf-?8$/.test(this.encoding)) throw new Error('Unsupported encoding: '+this.encoding);
      let out=''; for(let i=0;i<bytes.length;){const a=bytes[i++]; if(a<128){out+=String.fromCharCode(a);continue;}
        let n=a>=194&&a<=223?1:a>=224&&a<=239?2:a>=240&&a<=244?3:0, value=a&(n===1?31:n===2?15:7);
        if(!n){out+='\ufffd';continue;} let count=0;
        while(count<n&&i<bytes.length&&(bytes[i]&192)===128){value=(value<<6)|(bytes[i++]&63);count++;}
        if(count!==n||value<(n===1?128:n===2?2048:65536)||value>1114111||(value>=55296&&value<=57343)) out+='\ufffd';else out+=String.fromCodePoint(value);
      } return out.replace(/^\ufeff/,'');}
  };
  globalThis.Buffer ||= class Buffer extends Uint8Array {
    static from(value,kind='utf8') {kind=String(kind).toLowerCase();
      if(typeof value==='string'){const bytes=kind==='base64'||kind==='base64url'?from64(value):kind==='hex'?Uint8Array.from(value.match(/[\da-f]{2}/gi)||[],x=>parseInt(x,16)): /^(latin1|ascii|binary)$/.test(kind)?Uint8Array.from(value,c=>c.charCodeAt(0)&255):utf8(value);return new Buffer(bytes);}
      return new Buffer(bytesOf(value));}
    static alloc(size,fill=0){return new Buffer(size).fill(fill);}
    static isBuffer(value){return value instanceof Buffer;}
    static byteLength(value,kind){return Buffer.from(value,kind).length;}
    static concat(list){const result=new Buffer(list.reduce((n,b)=>n+b.length,0));let i=0;for(const b of list){result.set(b,i);i+=b.length;}return result;}
    toString(kind='utf8',start=0,end=this.length){const bytes=this.subarray(start,end);kind=String(kind).toLowerCase();
      if(kind==='hex')return Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('');
      if(kind==='base64'||kind==='base64url'){const text=encode(latin(bytes));return kind==='base64url'?text.replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,''):text;}
      if(/^(latin1|ascii|binary)$/.test(kind))return latin(bytes);return new TextDecoder(kind).decode(bytes);}
    toJSON(){return {type:'Buffer',data:Array.from(this)};}
  };
  const formDecode=value=>{try{return decodeURIComponent(value.replace(/\+/g,' '));}catch{return value;}};
  globalThis.URLSearchParams ||= class {
    constructor(value=''){this.list=typeof value==='string'?value.replace(/^\?/,'').split('&').filter(Boolean).map(x=>{const i=x.indexOf('=');return [formDecode(i<0?x:x.slice(0,i)),formDecode(i<0?'':x.slice(i+1))];}):Array.isArray(value)||value instanceof URLSearchParams?Array.from(value,([k,v])=>[String(k),String(v)]):Object.entries(value).map(([k,v])=>[k,String(v)]);}
    append(k,v){this.list.push([String(k),String(v)]);this.change?.();}
    delete(k){this.list=this.list.filter(x=>x[0]!==String(k));this.change?.();}
    set(k,v){k=String(k);v=String(v);const i=this.list.findIndex(x=>x[0]===k);if(i<0)this.list.push([k,v]);else{this.list[i]=[k,v];this.list=this.list.filter((x,j)=>j<=i||x[0]!==k);}this.change?.();}
    get(k){return this.list.find(x=>x[0]===String(k))?.[1]??null;}
    getAll(k){return this.list.filter(x=>x[0]===String(k)).map(x=>x[1]);}
    has(k){return this.get(k)!==null;}
    entries(){return this.list[Symbol.iterator]();}
    keys(){return this.list.map(x=>x[0])[Symbol.iterator]();}
    values(){return this.list.map(x=>x[1])[Symbol.iterator]();}
    forEach(fn,self){for(const [k,v] of this.list)fn.call(self,v,k,this);}
    [Symbol.iterator](){return this.entries();}
    toString(){const enc=v=>encodeURIComponent(v).replace(/%20/g,'+');return this.list.map(([k,v])=>enc(k)+'='+enc(v)).join('&');}
  };
  globalThis.URL ||= class {
    constructor(value,base){let href=String(value);if(!/^https?:\/\//i.test(href)&&base!==undefined)href=joinUrl(String(base),href);
      const m=href.match(/^(https?:)\/\/([^/?#]+)([^?#]*)(\?[^#]*)?(#.*)?$/i);if(!m)throw TypeError('Invalid HTTP URL');
      this.protocol=m[1].toLowerCase();this.host=m[2].toLowerCase();this.hostname=this.host.replace(/:\d+$/,'');this.port=this.host.slice(this.hostname.length+1);this.pathname=m[3]||'/';this.hash=m[5]||'';this._search=m[4]||'';
      this.searchParams=new URLSearchParams(this._search);this.searchParams.change=()=>{const q=this.searchParams.toString();this._search=q?'?'+q:'';};}
    get search(){return this._search;} set search(value){this._search=value?(String(value).startsWith('?')?String(value):'?'+value):'';this.searchParams.list=new URLSearchParams(this._search).list;}
    get origin(){return this.protocol+'//'+this.host;}
    get href(){return this.origin+this.pathname+this.search+this.hash;}
    toString(){return this.href;} toJSON(){return this.href;}
  };
})();
`;

// Loaded only by the native runtime; lightweight test runtimes can supply their own host.
export const quickJSBundledHost = String.raw`
(async () => {
  if (!globalThis.__marcoNativeModules) return true;
  const [cheerio,crypto,pako] = await Promise.all([
    import('assets://js/lib/cheerio.min.js'), import('assets://js/lib/crypto-js.js'), import('assets://js/lib/pako.min.js')
  ]);
  const C=crypto.default, P=pako.default;
  globalThis.CryptoJS=C; globalThis.pako=P; globalThis.cheerio=cheerio.default;
  globalThis.md5X=value=>C.MD5(String(value)).toString();
  globalThis.gzip=value=>Buffer.from(P.gzip(new TextEncoder().encode(value))).toString('base64');
  globalThis.ungzip=value=>new TextDecoder().decode(P.ungzip(Buffer.from(value,'base64')));
  const modules={'cheerio':cheerio.default,'crypto-js':C,'pako':P};
  const before=globalThis.require;
  globalThis.require=name=>Object.prototype.hasOwnProperty.call(modules,name)?modules[name]:before?before(name):(()=>{throw Error('Module unavailable: '+name);})();
  globalThis.nativeCrypto=request=>{
    const bytes=name=>request[name+'Text']!==undefined?C.enc.Utf8.parse(String(request[name+'Text'])):request[name+'Hex']!==undefined?C.enc.Hex.parse(String(request[name+'Hex'])):C.enc.Base64.parse(String(request[name]||''));
    const answer=value=>request.output==='hex'?{hex:value.toString(C.enc.Hex)}:request.output==='text'?{text:value.toString(C.enc.Utf8)}:{data:value.toString(C.enc.Base64)};
    const alg={md5:'MD5',sha1:'SHA1',sha256:'SHA256',sha512:'SHA512'}[String(request.alg).toLowerCase()];
    if(request.op==='hash'&&alg)return {hex:C[alg](bytes('data')).toString()};
    if(request.op==='hmac'&&alg)return {hex:C['Hmac'+alg](bytes('data'),bytes('key')).toString()};
    if(request.op==='aes'){const key=bytes('key'),iv=bytes('iv'),data=bytes('data'),mode=String(request.mode||'CBC').toUpperCase();
      if(![16,24,32].includes(key.sigBytes)||!['ECB','CBC'].includes(mode)||mode==='CBC'&&iv.sigBytes!==16)throw Error('Invalid AES key, IV or mode');
      const cfg={iv,mode:C.mode[mode],padding:request.padding===false?C.pad.NoPadding:C.pad.Pkcs7};
      const result=request.encrypt?C.AES.encrypt(data,key,cfg).ciphertext:C.AES.decrypt(C.lib.CipherParams.create({ciphertext:data}),key,cfg);return answer(result);}
    if(request.op==='random'){const count=Number(request.count);if(!Number.isInteger(count)||count<1||count>1024)throw Error('Invalid random count');return {data:Buffer.from(globalThis.__marcoRandomBytes(count)).toString('base64')};}
    if(request.op==='inflate'){const input=Buffer.from(bytes('data').toString(C.enc.Base64),'base64');const output=request.raw?P.inflateRaw(input):P.inflate(input);return answer(C.enc.Base64.parse(Buffer.from(output).toString('base64')));}
    throw Error('Unsupported nativeCrypto operation: '+request.op);
  };
  const select=(html,parts,single)=>{const $=cheerio.load(String(html||''),null,false);let node=$.root();for(const part of parts.filter(Boolean)){node=node.find(part.trim());if(single)node=node.first();}return {$,node};};
  globalThis.pdfa=(html,expression)=>{const {$,node}=select(html,String(expression).split('&&'),false);return node.toArray().map(x=>$.html(x));};
  globalThis.pdfh=(html,expression)=>{const parts=String(expression).split('&&');const field=parts.pop();const {$,node:found}=select(html,parts,true);const node=parts.length?found:found.children().first();
    if(/^text(?:content)?$/i.test(field))return (parts.length?node:$.root()).text().trim();
    if(/^html$/i.test(field))return node.html()||'';return node.attr(field.replace(/^@/,''))||'';};
  globalThis.pd=(html,expression,base)=>{let v=pdfh(html,expression);if(/(?:^|&&)style$/i.test(expression))v=/url\(\s*(['"]?)(.*?)\1\s*\)/i.exec(v)?.[2]||'';if(!v)return '';try{return joinUrl(base||globalThis.MY_URL||globalThis.HOST,v);}catch{return v;}};
  return true;
})()
`;
