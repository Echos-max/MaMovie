import { str, type Rule } from './rule-request';

export const isBiu = (api:string) => /^csp_X?Biubiu2?(?:Guard)?$/i.test(api.trim());

/** BiuBiu and XBPQ both use pairs of literal boundaries. Preserve the source's distinct home/search scopes. */
export function biuRule(raw: Rule, mode: 'home' | 'category' | 'search' = 'category'): Rule {
  const values = (key: string) => str(raw[key]);
  const pair = (key:string) => {
    const a = values(key + 'qian'), b = values(key + 'hou');
    return a && b ? a + '&&' + b : '';
  };
  const scope = mode === 'home' ? 'zhuye' : mode === 'search' ? 'ss' : 'fenlei';
  const matches = (field:string) => pair(scope + field) || pair(field);
  const pick = (field:string) => values(scope + field) || values(field);
  const prefix = pick('lianjieqianzhui') || (mode === 'search' ? values('sousuohouzhui') : '');
  const suffix = pick('lianjiehouzhui') || (mode === 'search' ? values('ssljhouzhui') : '');
  const reverse = /^(?:1|true|是)$/i.test(values('daoxu') || values('bfdaoxu') || values('shifoudaoxu'));
  const search = values('sousuoqian');
  return {
    ...raw, '主页url':values('shouye') || values('url'), '分类':values('fenlei') || values('分类'),
    '搜索url':search ? search + '{wd}' + values('sousuohou') : '',
    '二次截取':pick('shifouercijiequ') === '1' ? matches('jiequ') : '',
    '数组':matches('jiequshuzu'), '标题':matches('biaoti'), '副标题':matches('fubiaoti'),
    '图片':matches('tupian'), '链接':matches('lianjie'),
    '图片前缀':pick('tupianqianzhui'), '图片后缀':pick('tupianhouzhui'),
    '链接前缀':prefix, '链接后缀':suffix,
    '线路数组':pair('xljiequshuzu'), '线路标题':pair('xlbiaoti'),
    '播放数组':pair('bfjiequshuzu'),'播放列表':pair('bfyjiequshuzu') || '<a&&</a>',
    '播放标题':pair('bfbiaoti'),'播放链接':pair('bflianjie'),
    '播放链接前缀':values('bflianjieqianzhui') || values('bfqianzhui'),
    '播放链接后缀':values('bflianjiehouzhui') || values('bfhouzhui'),
    '反转选集':reverse, '简介':pair('juqing'),'年份':pair('niandai'),'地区':pair('diqu'),
    '类型':pair('leixing'),'主演':pair('zhuyan'),'导演':pair('daoyan'),'状态':pair('zhuangtai'),
  };
}

export function biuCategory(rule: Rule, id: string) {
  const suffix = str(rule.fenleihouzhui ?? rule.houzhui);
  if (/\{(?:catePg|pg)\}|fypage/i.test(id)) return id.replace(/fypage/gi,'{catePg}');
  return suffix && id.endsWith(suffix) ? id : id + '{catePg}' + suffix;
}
