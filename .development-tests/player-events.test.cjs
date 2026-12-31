// Drive the screen's actual event handlers, with a stand-in for the native view and hooks.
const fs = require('node:fs');
const ts = require('typescript');
const assert = require('node:assert/strict');
const Module = require('node:module');
const compile = (module,filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
  fileName:filename, compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},
}).outputText,filename);
require.extensions['.ts']=compile;
require.extensions['.tsx']=compile;
const effects=[], saved=[], calls=[], updates=[], resolvedEpisodes=[];
let change, background, systemBack;
let slots=[],cursor=0;
const el=(type,props,key)=>({type,props,key});
const episodes=[{id:'one',name:'上',lineId:'a'},{id:'two',name:'下',lineId:'a'}];
const loads={
  'react/jsx-runtime':{jsx:el,jsxs:el},
  react:{
    useCallback:fn=>fn,
    useEffect:fn=>effects.push(fn),
    useRef:current=>slots[cursor++]??={current},
    useState:value=>{
      const slot=slots[cursor++]??={value:typeof value==='function'?value():value};
      return [slot.value,update=>{
        slot.value=typeof update==='function'?update(slot.value):update;
        updates.push(slot.value);
      }];
    },
  },
  'react-native':{StyleSheet:{create:x=>x},Pressable:'Pressable',
    Platform:{OS:'android'},
    BackHandler:{addEventListener:(event,fn)=>{
      assert.equal(event,'hardwareBackPress');
      systemBack=fn;
      return {remove(){ systemBack=undefined; }};
    }},
    AppState:{currentState:'active',addEventListener:(_,fn)=>{background=fn;return {remove(){}};}}},
  'expo-screen-orientation':{OrientationLock:{},lockAsync:async()=>{}},
  'react-native-safe-area-context':{useSafeAreaInsets:()=>({top:0,bottom:0,left:0,right:0})},
  'expo-router':{useRouter:()=>({canDismiss:()=>true,dismiss:()=>calls.push('dismiss')}),
    useFocusEffect:fn=>effects.push(fn),
    useLocalSearchParams:()=>({url:'https://example.test/one.mp4',sourceId:'1',movieId:'M',movieTitle:'影片',
      episodeId:'one',episodeName:'上',lineId:'a',resumePosition:'25'})},
  'expo-blur':{},'expo-linear-gradient':{},'expo-status-bar':{},
  '@/components/liquid-glass':{GlassSurface:'GlassSurface'},
  'marco-avplayer':{MarcoAVPlayerView:'AVPlayer'},
  '@/services/database':{saveWatchProgress:async x=>saved.push(x),readWatchProgress:async()=>({current_time:6,episode_name:'下'}),
    readSkipTimes:async()=>({intro:0,outro:0}),readPlayerOptions:async()=>require('../src/services/player-options.ts').defaultOptions},
  '@/services/player-options':require('../src/services/player-options.ts'),
  '@/services/source-library':{listMovieSourceRuntimeInfo:async()=>[{source:{id:1,site_key:'test'}}]},
  '@/services/source-adapter-runtime':{getSourceMovieDetail:async()=>({episodes}),
    getSourcePlayback:async(_,episode)=>{
      resolvedEpisodes.push(episode.id);
      return {url:'https://example.test/'+episode.id+'.mp4?version='+resolvedEpisodes.length,
        headers:{Referer:'https://example.test/detail'}};
    }},
  '@/services/episode-navigation':require('../src/services/episode-navigation.ts'),
  '@/services/movie-identity':require('../src/services/movie-identity.ts'),
  '@/services/movie-data':{searchMoviesAcrossSources:async()=>[]},
};
const load=Module._load;
Module._load=function(name,...args){
  if(name.startsWith('@/components/player/')) return {mediaDescription:()=>''};
  if (args[0]?.filename.endsWith('playback-routing.ts') && name.startsWith('./')) {
    const mock = loads['@/services/' + name.slice(2)];
    if (mock) return mock;
  }
  return loads[name] ?? load.call(this,name,...args);
};
const screen=require('../src/app/player.tsx').default;
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function render(native = {}) {
  slots=[];
  const buttons=[];
  let player,cleanups;
  function refresh(runUpdatedEffects = false) {
    cursor=0;
    buttons.length=0;
    const component=screen();
    const tree=component.type({change,onChange:value=>{change=value;},
      session:{...component.props.session,options:loads['@/services/player-options'].defaultOptions}});
    const registered=effects.splice(0);
    if(!cleanups) cleanups=registered.map(fn=>fn());
    else if(runUpdatedEffects) cleanups.push(...registered.map(fn=>fn()));
    walk(tree);
  }
  function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node?.props) return;
    if (node.type==='AVPlayer') player=node.props;
    if (node.type==='Pressable') buttons.push(node.props);
    walk(node.props.children);
  }
  refresh();
  player.ref.current={play:async()=>calls.push('play'),pause:async()=>calls.push('pause'),seekTo:async n=>calls.push(n),
    setPlaybackRate:async n=>calls.push('rate:'+n),...native};
  return {
    refresh,
    status:(status,duration)=>player.onStatusChange({nativeEvent:{status,duration}}),
    progress:currentTime=>player.onProgress({nativeEvent:{currentTime,duration:100,isLive:false}}),
    fail:(retryable=true,engineFallback=false)=>player.onPlaybackError({nativeEvent:{message:'offline',retryable,engineFallback}}),
    button:label=>buttons.find(button=>[button.children].flat().some(node=>node?.props?.children===label)).onPress(),
    unmount:()=>cleanups.forEach(fn=>fn?.()),
  };
}
async function main(){
  const first=render();
  assert.equal(systemBack(),true);
  assert.equal(calls.length,0);
  first.status('ready');await tick();
  assert.deepEqual(calls,[25,'play']);
  first.progress(0);await tick();assert.equal(saved.length,0);
  first.progress(32);first.status('paused');await tick();
  assert.equal(saved.at(-1).currentTime,32);
  first.progress(34);background('inactive');await tick();
  assert.equal(saved.at(-1).currentTime,34);
  first.button('▶|');await tick();
  assert.equal(change.episodeId,'two');
  assert.equal(change.resumePosition,'6');
  assert.equal(change.playbackRate,1);
  first.unmount();await tick();
  assert.equal(systemBack,undefined);
  change.playbackRate=1.25;
  const second=render();
  second.status('ready');await tick();
  assert.deepEqual(calls.slice(-3),[6,'rate:1.25','play']);
  second.progress(14);second.fail();await new Promise(resolve=>setTimeout(resolve,1550));
  assert.deepEqual(resolvedEpisodes,['two','two']);
  assert.ok(updates.some(value=>value?.url==='https://example.test/two.mp4?version=2' &&
    value.headers.Referer==='https://example.test/detail'));
  const beforeStale=calls.length;
  second.status('ready');await tick();
  assert.equal(calls.length,beforeStale,'old playback instance must not seek or play');
  second.refresh();
  second.status('ready');await tick();
  assert.deepEqual(calls.slice(-3),[14,'rate:1.25','play']);
  second.progress(99);second.status('ended');await tick();
  assert.equal(saved.at(-1).episodeId,'two');
  assert.equal(saved.at(-1).completed,true);
  await second.button('‹');await tick();
  assert.equal(calls.at(-1),'dismiss');
  second.unmount();
  change=undefined;
  const autoplay=render();
  autoplay.status('ready');await tick();
  autoplay.progress(100);
  const before=resolvedEpisodes.length;
  autoplay.status('ended');autoplay.status('ended');await tick();
  assert.equal(change.episodeId,'two');
  assert.equal(resolvedEpisodes.length,before+1);
  autoplay.unmount();

  change=undefined;
  const staged=[];
  const picture=render({
    stagePictureEpisodes:async value=>staged.push(JSON.parse(value)),
    pictureHandoff:async()=>({token:'1',position:18,completed:[{token:'initial',duration:100}]}),
  });
  picture.status('ready',100);await tick();
  picture.progress(30);picture.refresh(true);await tick();
  assert.equal(staged.at(-1).episodes.length,1);
  assert.match(staged.at(-1).episodes[0].url,/\/two\.mp4/);
  assert.equal(staged.at(-1).episodes[0].start,6);
  assert.equal(staged.at(-1).outro,0);
  background('active');await tick();
  assert.equal(change.episodeId,'two');
  assert.equal(change.resumePosition,'18');
  assert.equal(saved.at(-1).episodeId,'one');
  assert.equal(saved.at(-1).completed,true);
  picture.unmount();

  change=undefined;
  loads['@/services/database'].readSkipTimes=async()=>({intro:31,outro:12});
  const skip=render();
  skip.status('ready',100);await tick();
  assert.deepEqual(calls.slice(-2),[31,'play']);
  skip.progress(32);skip.progress(89);skip.progress(90);await tick();
  assert.equal(change.episodeId,'two');
  assert.equal(saved.at(-1).completed,true);
  skip.unmount();
  change=undefined;
  loads['@/services/database'].readSkipTimes=async()=>({intro:5,outro:12});
  loads['marco-avplayer'].mpvSupported=true;
  const dual=render();
  dual.status('ready',100);await tick();
  assert.deepEqual(calls.slice(-2),[25,'play']);
  dual.progress(42);
  dual.fail(false,true);await tick();
  dual.refresh();
  dual.status('ready',100);await tick();
  assert.deepEqual(calls.slice(-2),[42,'play']);
  assert.ok(updates.includes('mpv'));
  dual.fail(false,true);await tick();
  assert.equal(updates.filter(x=>x==='mpv').length,1);
  dual.unmount();
  loads['marco-avplayer'].mpvSupported=false;
  loads['@/services/database'].readSkipTimes=async()=>({intro:0,outro:0});

  change=undefined;
  episodes.push({id:'other-one',name:'上',lineId:'b'});
  const failover=render();
  failover.status('ready');await tick();
  failover.progress(40);
  failover.fail(false);await tick();
  assert.equal(change.episodeId,'other-one');
  assert.equal(change.lineId,'b');
  assert.equal(change.resumePosition,'40');
  assert.deepEqual(change.triedLines,['a','b']);
  failover.unmount();
  const alternate=render();
  const attempted=resolvedEpisodes.length;
  alternate.fail(false);await tick();
  assert.equal(resolvedEpisodes.length,attempted);
  alternate.unmount();

  const { resolveFallback, findPlayableCatalog }=require('../src/services/playback-routing.ts');
  const { sameEpisode }=require('../src/services/episode-navigation.ts');
  assert.equal(sameEpisode('第二季 第十二集','S02E12'),true);
  assert.equal(sameEpisode('第二季 第十二集','S01E12'),false);
  assert.equal(sameEpisode('第02集(上)','第2集下'),false);
  assert.equal(sameEpisode('第2集','第2集：预告'),false);
  const work={sourceId:1,title:'北方 第二季 [4K]',year:'2023',aliases:['The North']};
  loads['@/services/movie-data'].searchMoviesAcrossSources = async (query,options) => {
    assert.equal(query.keyword,'北方');
    for (const [id,title,year] of [[1,'北方第二季','2023'],[2,'北方第一季','2023'],
      [3,'北方第二季','2012'],[4,'The North S02','2023']]) {
      const source={id};
      if (options.includeSource(source)) await options.onSection({source,items:[{sourceId:id,id:'show',title,year}]});
    }
    return [];
  };
  loads['@/services/source-adapter-runtime'].getSourceMovieDetail=async(source,item)=>{
    assert.equal(source.id,4);
    return {...item,episodes:[{id:'wrong',name:'S01E02',lineId:'a'},{id:'right',name:'S02E02',lineId:'a'}]};
  };
  const fallback=await resolveFallback(work,{id:'two',lineId:'a',name:'第2集'},()=>true);
  assert.equal(fallback.episode.id,'right');
  assert.deepEqual(fallback.triedSources,[1]);
  assert.equal(await resolveFallback(work,{id:'two',name:'2'},()=>true,undefined,[],[4]),undefined);
  assert.equal(await resolveFallback(work,{id:'two',name:'2'},()=>false),undefined);
  loads['@/services/source-adapter-runtime'].getSourceMovieDetail=async(source,item)=>({...item,
    episodes:[{id:'one',name:'第1集',lineId:'browser'},{id:'two',name:'第1集',lineId:'direct'}]});
  loads['@/services/source-adapter-runtime'].getSourcePlayback=async(s,e)=>e.lineId==='browser'
    ? {kind:'web-page',url:'https://example.test/film'} : {url:'https://example.test/media.m3u8'};
  const catalog=await findPlayableCatalog(work,()=>true);
  assert.equal(catalog.source.id,4);
  assert.equal(catalog.firstLine,'direct');
  assert.equal(catalog.detail.episodes.length,2);
  loads['@/services/source-adapter-runtime'].getSourcePlayback=async()=>({kind:'web-page',url:'https://example.test/film'});
  assert.equal(await findPlayableCatalog(work,()=>true),undefined);
  assert.equal(await findPlayableCatalog(work,()=>false),undefined);
  console.log('播放器事件通过，含断网重试、自动连播、失败换线和防止循环换线。');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
