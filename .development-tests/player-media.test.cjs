const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
require.extensions['.ts'] = (mod, path) => mod._compile(ts.transpileModule(fs.readFileSync(path, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText,path);
const {parseSubtitles, parseDanmaku, activeCues, searchTimedText, timedTextUrl} = require('../src/services/timed-text.ts');
const {availableEngine, chooseEngine, dragRate, skipMarkers, skipWindow, normalizeOptions, normalizeSkipTimes} = require('../src/services/player-options.ts');

async function run() {
  const cues = parseSubtitles('1\r\n00:00:29,250 --> 00:00:32,000\r\n<b>甲</b>\r\n乙 &amp; 丙\r\n\r\n2\r\n00:00:31,500 --> 00:00:33,000\r\n第二行');
  assert.equal(activeCues(cues, 29).length,0);
  assert.equal(activeCues(cues,30)[0].text,'甲\n乙 & 丙');
  assert.equal(activeCues(cues,31.75).length,2);
  assert.equal(activeCues(cues,32).length,1);
  assert.equal(activeCues(cues,33).length,0);
  const vtt=parseSubtitles('WEBVTT\n\n00:03.500 --> 00:05.000 align:start\n测试');
  assert.equal(vtt.entries[0].start,3.5);
  const ass=parseSubtitles('[Events]\nFormat: Start, End, Text\nDialogue: 0:00:02.00,0:00:04.50,{\\i1}甲,乙\\N丙');
  assert.deepEqual(ass.entries,[{start:2,end:4.5,text:'甲,乙\n丙'}]);
  const ttml=parseSubtitles('<tt><body><p begin="4s" dur="2000ms"><span>你好</span><br/>世界</p></body></tt>');
  assert.deepEqual(ttml.entries,[{start:4,end:6,text:'你好\n世界'}]);
  assert.throws(()=>parseSubtitles('<body>bad file</body>'), /没有识别/);
  const xml=parseDanmaku('<i><d p="29,1,25,16711680,0,0,0,0">左 &amp; 右</d><d p="1,4,20,255">底部</d></i>');
  assert.equal(activeCues(xml,31)[0].text,'左 & 右');
  assert.equal(xml.entries[0].mode,'bottom');
  assert.equal(xml.entries[1].color,'#ff0000');
  const comments=parseDanmaku(JSON.stringify({comments:[{p:'1.3,5,65280,0',m:'顶'},{time:5,content:'好'}, {p:'NaN',m:'无效'}]}));
  assert.equal(comments.entries[0].mode,'top');
  assert.equal(comments.entries[0].color,'#00ff00');
  assert.equal(comments.entries.length,2);
  assert.throws(()=>timedTextUrl('file:///tmp/blocked'));
  assert.throws(()=>timedTextUrl('https://user:secret@example.test/file'));
  const previous = global.fetch;
  try {
    global.fetch=async target=>{
      const url=new URL(target);
      if (url.pathname.endsWith('/episodes')) {
        assert.equal(url.searchParams.get('anime'),'测试剧');
        return Response.json({animes:[{animeTitle:'测试剧',episodes:[{episodeId:7,episodeTitle:'第一集'}]}]});
      }
      assert.equal(url.searchParams.get('episode'),'第一集');
      return Response.json({results:[{url:'./test.srt',name:'中文'},{url:'file:///tmp/no'}]});
    };
    const [match]=await searchTimedText('https://host.test/dm','danmaku','测试剧','第一集');
    assert.equal(match.url,'https://host.test/dm/api/v2/comment/7?withRelated=true&chConvert=1');
    assert.deepEqual(await searchTimedText('https://host.test/search','subtitle','测试剧','第一集'),
      [{url:'https://host.test/test.srt',label:'中文'}]);
  } finally {global.fetch=previous;}
  assert.deepEqual(normalizeSkipTimes({intro:Infinity,outro:2100}),{intro:0,outro:1800});
  assert.equal(skipWindow({intro:90,outro:90},150),undefined);
  assert.deepEqual(skipWindow({intro:80,outro:60},1800),{start:80,end:1740});
  assert.deepEqual(skipMarkers({intro:10,outro:20},100),[
    {label:'片头结束',percent:10},{label:'片尾开始',percent:80},
  ]);
  assert.deepEqual(skipMarkers({intro:90,outro:90},150),[]);
  assert.equal(normalizeOptions({rate:8}).rate,4);
  assert.equal(normalizeOptions({autoFallback:false}).autoFallback,false);
  assert.equal(normalizeOptions({}).autoFallback,true);
  assert.equal(chooseEngine('auto','https://example.test/v.mkv?key=a'),'mpv');
  assert.equal(chooseEngine('auto','https://example.test/v.m3u8'),'avplayer');
  assert.equal(chooseEngine('avplayer','https://example.test/v.mkv'),'avplayer');
  const enhanced = normalizeOptions({defaultEngine:'aether',upscale:true,fullDolbyVision:true});
  assert.equal(enhanced.upscale,true);
  assert.equal(enhanced.fullDolbyVision,true);
  assert.equal(availableEngine(enhanced.defaultEngine,'https://example.test/v.mp4',true,true),'aether');
  assert.equal(availableEngine(enhanced.defaultEngine,'https://example.test/v.mp4',true,false),'avplayer');
  assert.equal(dragRate(2,-500),1.25);
  assert.equal(dragRate(2,510),3);
  assert.equal(normalizeOptions({defaultEngine:'unknown'}).defaultEngine,'auto');
  console.log('字幕、弹幕、在线匹配、分段索引、双内核选择和跳过范围测试通过。');
}
run().catch(error=>{console.error(error);process.exitCode=1;});
