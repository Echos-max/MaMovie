// Drive the original detail screen with a fixture adapter and real in-memory media routing.
const fs=require('node:fs'),Module=require('node:module'),ts=require('typescript'),assert=require('node:assert/strict');
require.extensions['.tsx']=require.extensions['.ts']=(module,file)=>module._compile(
  ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,
    module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,file);
const {playbackForRoute}=require('../src/services/playback-session.ts');
const {macCmsHtmlPort}=require('../src/services/source-adapters/maccms-html-port.ts');
const resolver=require('../src/services/source-adapters/vod-playback-resolver.ts');
const source={id:27,name:'独播┃秒播',api:'csp_WexAiDuBoKuGuard',site_key:'Duboku',ext_json:null};
const port=macCmsHtmlPort(source);
let slots=[],effects=[],cursor=0,routes=[],warnings=[],web=false,interaction,official=false;
const openedUrls=[];
const react={
  useRef:value=>slots[cursor++]??={current:value},
  useState:value=>{
    const slot=slots[cursor++]??={value:typeof value==='function'?value():value};
    return [slot.value,next=>{slot.value=typeof next==='function'?next(slot.value):next}];
  },
  useContext:()=>({setIsHidden:()=>{}}),
  useEffect:fn=>effects.push(fn),
};
const el=(type,props,key)=>({type,props,key});
const page='https://www.dbku.tv/vodplay/90-1-2.html';
const url='https://media.example.test/episode2.m3u8?token=test%2Fok';
global.fetch=async input=>{
  if(input==='https://www.dbku.tv/voddetail/90.html')return new Response(
    '<h1>长剧</h1><div id="playlist1"><a href="/vodplay/90-1-1.html">第1集</a><a href="/vodplay/90-1-2.html">第2集</a></div>');
  assert.equal(input,page);
  return new Response('<script>var player_data = '+ JSON.stringify({encrypt:2,url:Buffer.from(encodeURIComponent(url)).toString('base64')})+';</script>');
};
const mocks={
  react,'react/jsx-runtime':{jsx:el,jsxs:el},
  'react-native':{StyleSheet:{create:o=>Object.fromEntries(Object.keys(o).map(k=>[k,k]))},
    Animated:{Value:class{interpolate(){return 0}},event:()=>{}},TouchableOpacity:'Press',
    useWindowDimensions:()=>({width:390,height:844}),Alert:{alert:(...args)=>warnings.push(args)}},
  'expo-router':{useRouter:()=>({push:r=>routes.push(r)}),useLocalSearchParams:()=>({sourceId:'27',movieId:'90',title:'长剧'})},
  '@expo/vector-icons':{},'@/services/tmdb':{getPosterUrl:()=>null,tmdbImageUrl:()=>null,vodBackdropUrl:()=>null,matchEpisodeInfo:()=>undefined},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,left:0})},
  'expo-linear-gradient':{LinearGradient:'LinearGradient'},
  'expo-web-browser':{openBrowserAsync:async url=>openedUrls.push(url)},
  '@/components/liquid-glass':{GlassButton:'GlassButton'},
  '@/components/episode-grid':{EpisodeGrid:'EpisodeGrid'},
  '@/components/form-sheet':{FormSheet:'FormSheet'},
  '@/components/movie-artwork':{ArtworkImage:'ArtworkImage'},
  '@/hooks/use-vod-metadata':{useVodMetadata:()=>({episodeInfo:[]})},
  '@/services/movie-identity':require('../src/services/movie-identity.ts'),
  '@/services/source-library':{listMovieSourceRuntimeInfo:async()=>[{source}]},
  '@/services/database':{readWatchProgress:async()=>null,readPlayerOptions:async()=>({autoFallback:true})},
  '@/services/episode-navigation':require('../src/services/episode-navigation.ts'),
  '@/services/playback-session':require('../src/services/playback-session.ts'),
  '@/services/playback-routing':{resolveFallback:async()=>undefined},
  '@/services/source-adapters/vod-playback-resolver':resolver,
  '@/services/source-adapter-runtime':{getSourceMovieDetail:(s,item)=>official
    ? {...item,episodes:[],officialWatchUrl:'https://cn.babybus.com/product/video'} : port.getDetail(s,item),
    getSourcePlayback:async(s,ep)=>{
      if(interaction)throw interaction;
      return web?{kind:'web-page',url:page}:port.getPlayback(s,ep);
    }},
};
const load=Module._load;
Module._load=function(name,...rest){return mocks[name]??load.call(this,name,...rest)};
const detail=require('../src/app/detail.tsx').default;
Module._load=load;
function render(){
  cursor=0;
  const buttons=[];
  function visit(n){
    if(Array.isArray(n))return n.forEach(visit);
    if(!n?.props)return;
    if(n.type==='Press')buttons.push(n);
    visit(n.props.children);
  }
  visit(detail());
  return buttons;
}
async function run(){
  render();
  effects.splice(0).forEach(fn=>fn());
  await new Promise(resolve=>setImmediate(resolve));
  const episode=render().find(n=>n.key===2&&n.props.style?.[0]==='epNumBtn');
  assert.ok(episode,'second episode should appear');
  episode.props.onPress();
  const play=()=>render().find(n=>n.props.style==='playBtn').props.onPress();
  await play();
  assert.deepEqual(warnings,[]);
  assert.equal(routes.length,1);
  assert.equal(routes[0].pathname,'/player');
  const params=routes[0].params;
  assert.equal(params.episodeName,'第2集');
  assert.equal(params.url,undefined);
  const media=playbackForRoute(params.playbackId);
  assert.equal(media.url,url);
  assert.equal(media.headers.Referer,page);
  web=true;
  await play();
  assert.equal(routes.length,1);
  assert.equal(warnings.length,1);
  let attempts=0;
  interaction=new resolver.VodWebInteractionRequired('watch.example.test',async signal=>{
    assert.equal(signal.aborted,false);
    attempts++;
    return {url};
  });
  const opened=play();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(attempts,0);
  warnings.at(-1)[2][1].onPress();
  await opened;
  assert.equal(attempts,1);
  assert.equal(routes.length,2);
  official=true;
  slots=[];
  effects=[];
  render();
  effects.splice(0).forEach(fn=>fn());
  await new Promise(resolve=>setImmediate(resolve));
  await play();
  assert.deepEqual(openedUrls,['https://cn.babybus.com/product/video']);
  assert.equal(routes.length,2);
  assert.equal(playbackForRoute(routes[1].params.playbackId).url,url);
  const cancelled=play();
  await new Promise(resolve=>setImmediate(resolve));
  warnings.at(-1)[2][0].onPress();
  await cancelled;
  assert.equal(attempts,1);
  assert.equal(routes.length,2);
  console.log('原详情页选择独播第 2 集、路由至内置播放器、拒绝网页播放通过。');
}
run().catch(e=>{console.error(e);process.exitCode=1});
