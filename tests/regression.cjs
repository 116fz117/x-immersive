const assert = require('node:assert/strict');
const test = require('node:test');
const {env, header, like, normal} = require('./userscript-fixture.cjs');
const ticker = () => new Promise(resolve => setTimeout(resolve, 3));
test('Autoplay skips per-post scans of text-only cards and selects owned video over quoted media', () => {
    const t = env();
    let textScans = 0;
    for (let i = 1; i <= 20; i++) {
        const article = t.el(normal(i));
        const query = article.querySelectorAll.bind(article);
        article.querySelectorAll = selector => {textScans++; return query(selector);};
    }
    const quote = t.el('<article>' + header(101) + '<div role="link">' +
        header(102) + '<video></video></div></article>');
    const ownVideo = t.el('<article>' + header(103) +
        '<div data-testid="videoPlayer"><video></video><video></video></div></article>');
    assert.equal(t.api.bestVideoEntry()?.video, ownVideo.querySelector('video'));
    ownVideo.remove();
    assert.equal(t.api.bestVideoEntry(), null);
    quote.remove();
    assert.equal(t.api.bestVideoEntry(), null);
    assert.equal(textScans, 0);
});

test('Double wrappers, timeline cells, role articles and nested quote ownership',()=>{
  const t=env(); const quote='<div role="link" tabindex="0">'+header(777)+'<div data-testid="tweetText">QUOTED</div>'+like()+'</div>';
  const forms=[['<article><div data-testid="tweet">','</div></article>'],['<div role="article">','</div>'],['<div data-testid="cellInnerDiv">','</div>']];
  forms.forEach(([start,end],i)=>{const id=100+i; t.el(start+quote+header(id)+'<div data-testid="tweetText">CURRENT'+i+' <a href="/other/status/222">link</a></div>'+like()+end);});
  const list=t.api.entries();assert.deepEqual(Array.from(list,e=>e.key),['post:100','post:101','post:102']);
  for(let i=0;i<list.length;i++){const e=list[i];assert.equal(t.api.readCaption(e).text,'CURRENT'+i+' link');assert.ok(!t.api.nativeLike(t.api.articleFor(e)).closest('div[role="link"]'));}
});
test('Late body, fallback language node, emoji, links and full caption after eviction',()=>{
 const t=env(),a=t.el('<article>'+header(301)+'<div role="link"><p lang="en">QUOTED FALLBACK</p></div>'+like()+'</article>');
 const e=t.selected(301);t.api.activate(e);t.api.updateCaption(true);
 assert.ok(!t.caption().textContent.includes('QUOTED'));
 const full='Long caption. '.repeat(20)+'END'; const body=t.el('<div lang="en" style="color:black"><span>'+full+'</span><br><img alt="🎴"><a href="https://example.org/n">ref</a></div>',a);
 t.advance(600);t.api.updateCaption();assert.match(t.caption().textContent,/END/);assert.equal(t.api.readCaption(e).text,full+'\n🎴ref');
 assert.equal(t.caption().querySelector('img')?.alt,'🎴');assert.equal(t.caption().querySelector('a')?.href,'https://example.org/n');
 t.api.cacheEntries();t.d.fullscreenElement=t.api.hud;a.remove();t.api.updateCaption(true);assert.ok(t.caption().textContent.includes('END'));
 const cache=t.api.previewCache.get('post:301');assert.match(cache.bodyText,/END/);
 const b=t.el(normal(302,'NEIGHBOR'));t.api.activate(t.selected(302));t.api.updateCaption(true);assert.equal(t.caption().textContent,'NEIGHBOR');
 t.api.activate(e);t.api.updateCaption(true);assert.ok(t.caption().textContent.includes('END'));assert.ok(!t.caption().textContent.includes('NEIGHBOR'));
});
test('Tweet wrapper enclosing article keeps outer native action siblings',()=>{
 const t=env();const a=t.el('<div data-testid="tweet"><article>'+header(751)+'<div data-testid="tweetText">INNER BODY</div></article>'+like()+'</div>');
 const list=t.api.entries();assert.deepEqual(Array.from(list,e=>e.key),['post:751']);assert.equal(t.api.readCaption(list[0]).text,'INNER BODY');assert.ok(t.api.nativeLike(t.api.articleFor(list[0]))===a.querySelector('button'),'missing outer native like');
});
test('Generic outer tweet and an inner quoted article never collapse into the quote',()=>{
 const t=env();const post=t.el('<div data-testid="tweet"><div role="link">'+normal(790,'INNER QUOTE')+'</div>'+header(791)+'<div data-testid="tweetText">OUTER TEXT</div>'+like()+'</div>');
 const list=t.api.entries();assert.deepEqual(Array.from(list,e=>e.key),['post:791']);assert.equal(t.api.readCaption(list[0]).text,'OUTER TEXT');assert.ok(t.api.nativeLike(t.api.articleFor(list[0]))===post.querySelectorAll('button')[1]);
});
test('Inline native full-text expansion and same-status anchor',async()=>{
 const t=env(),a=t.el('<article>'+header(23)+'<div data-testid="tweetText">short<button data-testid="tweet-text-show-more-link">Show more</button></div></article>');t.api.activate(t.selected(23));t.api.updateCaption(true);
 const ctrl=a.querySelector('button');let clicks=0;ctrl.addEventListener('click',()=>{clicks++;ctrl.parentElement.textContent='expanded!';});
 t.caption().querySelector('[data-xi-more]').click();await ticker();assert.equal(clicks,1);assert.equal(t.caption().textContent,'expanded!');
 t.el('<a data-testid="tweet-text-show-more-link" href="/user/status/23">Show more</a>',a);
 t.api.updateCaption(true);assert.equal(t.caption().querySelector('[data-xi-more]').href,'https://x.com/user/status/23');
});
test('Full noteTweet beats a preceding teaser; media-only UI never becomes post body',()=>{
 const t=env(),a=t.el('<article>'+header(900)+'<div data-testid="tweetText">short…</div><div data-testid="noteTweet">Full original</div>'+like()+'</article>');
 t.api.activate(t.selected(900));t.api.updateCaption(true);assert.equal(t.caption().textContent,'Full original');
 const b=t.el('<article>'+header(901)+'<div lang="en">Translate post</div><div lang="en">Show more</div><div role="group"><p lang="en">Other action</p></div><div role="link"><div data-testid="tweetText">Quote</div></div><div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/example"></div>'+like()+'</article>');
 const e=t.selected(901);assert.equal(e.kind,'image');assert.equal(t.api.readCaption(e).text,'');t.api.activate(e);t.api.updateCaption(true);assert.ok(!/Translate post|Show more|Quote|Other action|Full original/.test(t.caption().textContent));
});
test('Exactly one selected native click on repeat press, rerender, unlike, both HUD states',async()=>{
 const t=env(),quote='<div role="link">'+header(80)+'<div data-testid="tweetText">QUOTE</div>'+like()+'</div>';
 const a=t.el('<article>'+header(50)+quote+'<div data-testid="tweetText">Own</div><div role="group"><button><span data-testid="like">3</span></button></div></article>'),other=t.el(normal(81));
 let own=0,stray=0;
 for(const q of [a.querySelector('div[role=link] button'),other.querySelector('button')])q.addEventListener('click',()=>stray++);
 let n=a.querySelectorAll('button').at(-1);const toggle=()=>{own++;const repl=t.el(like(own%2?'unlike':'like'),a).querySelector('button');n.parentElement.remove();n=repl;n.addEventListener('click',toggle);};n.addEventListener('click',toggle);
 const selected=t.selected(50);t.api.mountStage(selected);assert.equal(t.api.stage.key,'post:50');const run=t.api.toggleLike();await t.api.toggleLike();await run;
 assert.equal(own,1);assert.equal(stray,0);assert.ok(t.api.hud.querySelectorAll('[data-cmd="like"]').every(b=>b.getAttribute('aria-pressed')==='true'));
 await t.api.toggleLike();assert.equal(own,2);assert.equal(stray,0);
});
test('English, Chinese, Traditional Chinese accessible labels and disabled/ambiguous action exclusion',()=>{
 for(const [hint,state] of [['1 Like. Unlike',true],['3 次喜欢。喜欢',false],['Like',false],['Unlike',true],['取消喜歡',true]]){
   const t=env(),a=t.el('<article>'+header(11)+'<div role="group"><button disabled aria-label="Like">X</button><button aria-label="View likes">Bad</button><button aria-label="'+hint+'">4</button></div></article>');
   const n=t.api.nativeLike(a);assert.equal(n?.getAttribute('aria-label'),hint,hint);assert.equal(t.api.likeState(n),state,hint);
 }
});
test('Fullscreen: selected post unmount, native like on remounted target only',async()=>{
 const t=env(),a=t.el(normal(72,'selected')),b=t.el(normal(73,'adjacent'));let wrong=0,ok=0;
 b.querySelector('button').addEventListener('click',()=>wrong++);const e=t.selected(72);t.api.activate(e);t.api.updateCaption(true);a.remove();t.d.fullscreenElement=t.api.hud;
 assert.equal(t.api.articleFor(t.api.stage),null);assert.equal(t.api.likeControl(),null);
 const task=t.api.toggleLike();
 const remount=t.el(normal(72,'selected reloaded')),n=remount.querySelector('button');n.addEventListener('click',()=>{ok++;n.setAttribute('data-testid','unlike');});
 await task;assert.equal(ok,1);assert.equal(wrong,0);assert.equal(t.caption().textContent,'selected reloaded');
});
test('Recycled same DOM node confirms new identity, never likes adjacent or stale post',async()=>{
 const t=env(),a=t.el(normal(430));const e=t.selected(430);t.api.activate(e);t.api.updateCaption(true);let wrong=0;
 a.querySelector('time').closest('a').href='/user/status/431';a.querySelector('[data-testid="tweetText"]').textContent='DIFFERENT';a.querySelector('button').addEventListener('click',()=>wrong++);
 assert.equal(t.api.articleFor(e),null);await t.api.toggleLike();assert.equal(wrong,0);assert.ok(!t.caption().textContent.includes('DIFFERENT'));
});
test('Provisional mounted action pinned to original content; recycle refuses',async()=>{
 const t=env(),a=t.el('<article><div data-testid="tweetText">ORIGINAL</div>'+like()+'</article>');
 const e=t.api.entries()[0];assert.match(e.key,/^node:/);t.api.mountStage(e);t.api.updateLike();const n=a.querySelector('button');let clicks=0;n.addEventListener('click',()=>{clicks++;n.setAttribute('data-testid','unlike');});await t.api.toggleLike();assert.equal(clicks,1);
 a.querySelector('[data-testid="tweetText"]').textContent='RECYCLED';await t.api.toggleLike();assert.equal(clicks,1);
});
test('Provisional emoji-only body plus late button works; recycled body/ID rejected before sync',async()=>{
 const t=env(),a=t.el('<article><div lang="en"><img alt="🔥"></div></article>'),e=t.api.entries()[0];
 t.api.mountStage(e);const n=t.el(like(),a).querySelector('button');let clicks=0;n.addEventListener('click',()=>{clicks++;n.dataset.testid='unlike';});await t.api.toggleLike();assert.equal(clicks,1);
 a.querySelector('div[lang]').textContent='Different post';a.setAttribute('data-status-id','1500');await t.api.toggleLike();assert.equal(clicks,1);t.api.syncStage();assert.ok(t.api.stage.key!=='post:1500');
});
test('Provisional native button precedes its body; same video can acquire a source',async()=>{
 for(const fixture of ['<article>'+like()+'</article>','<article><div data-testid="videoPlayer"><video></video></div>'+like()+'</article>']){
  const t=env(),a=t.el(fixture),e=t.api.entries()[0];t.api.mountStage(e);const n=a.querySelector('button');let clicks=0;n.addEventListener('click',()=>{clicks++;n.dataset.testid='unlike';});
  const v=a.querySelector('video');if(v)v.src='blob:hydrated-src';else t.el('<div lang="en">late but original</div>',a);
  await t.api.toggleLike();assert.equal(clicks,1);
 }
});
test('Media modal with exact permalink merges only matching timeline origin',()=>{
 const t=env('/user/status/123/video/1');t.el(normal(999,'neighbor'));t.el(normal(123,'modal origin'));
 const dialog=t.el('<div role="dialog"><div data-testid="videoPlayer"><video></video></div></div>',t.d.body);
 const list=t.api.entries(),e=list.find(n=>n.video===dialog.querySelector('video'));
 assert.equal(e?.key,'post:123');assert.equal(t.api.readCaption(e).text,'modal origin');
 assert.equal(t.api.nativeLike(t.api.articleFor(e)),t.feed.querySelectorAll('button')[1]);
});
test('Standalone modal without identity never borrows visible post or like',()=>{
 const t=env();t.el(normal(999,'neighbor'));const dialog=t.el('<div role="dialog"><div data-testid="videoPlayer"><video></video></div></div>',t.d.body);
 const e=t.api.entries().find(x=>x.video===dialog.querySelector('video'));assert.match(e.key,/^node:/);assert.equal(t.api.articleFor(e),null);assert.equal(t.api.likeControl(e),null);assert.ok(!t.api.readCaption(e).text);
});
test('F key ignores auto-repeat and HUD button toggles same native control',async()=>{
 const t=env(),a=t.el(normal(650)),n=a.querySelector('button');let clicks=0;n.addEventListener('click',()=>{clicks++;n.dataset.testid=clicks%2?'unlike':'like';});
 t.api.mountStage(t.selected(650));const ev={key:'f',target:t.d.body,repeat:false,composedPath:()=>[t.d.body],preventDefault(){},stopImmediatePropagation(){}};
 for(const fn of t.handlers.get('keydown'))fn(ev);for(const fn of t.handlers.get('keydown'))fn({...ev,repeat:true});await ticker();assert.equal(clicks,1);
 const btn=t.api.hud.querySelector('[data-cmd="like"]');for(const fn of t.api.hud.handlers.get('click'))fn({target:btn,preventDefault(){},stopPropagation(){}});
 await ticker();assert.equal(clicks,2);assert.equal(btn.getAttribute('aria-pressed'),'false');
});
test('Multiple unlinked videos remain unidentified even on a media route',()=>{
 const t=env('/user/status/123/video/1');t.el(normal(123));
 t.el('<div role="dialog"><div data-testid="videoPlayer"><video></video></div><div data-testid="videoPlayer"><video></video></div></div>',t.d.body);
 const list=t.api.entries().filter(n=>n.video);assert.equal(list.length,2);assert.ok(list.every(e=>e.key.startsWith('node:')&&!t.api.articleFor(e)));
});
test('Linked modal at /home is revalidated after its permalink changes',()=>{
 const t=env();t.el(normal(420));t.el(normal(421));const dialog=t.el('<div role="dialog"><a href="/user/status/420/video/1"><div data-testid="videoPlayer"><video></video></div></a></div>',t.d.body);
 const e=t.api.entries().find(e=>e.video);assert.equal(e.key,'post:420');t.api.mountStage(e);const vid=dialog.querySelector('video');assert.equal(t.api.stage.video,vid);
 t.api.syncStage();assert.equal(t.api.stage.video,vid);assert.equal(t.api.readCaption(t.api.stage).text,'abc');
 dialog.querySelector('a').href='/user/status/421/video/1';assert.equal(t.api.articleFor(t.api.stage),null);assert.equal(t.api.likeControl(t.api.stage),null);
});
test('Standalone modal only promotes provisional video after matching media source',()=>{
 for(const changed of [false,true]){
  const t=env();t.el(normal(422,'media origin'));const dialog=t.el('<div role="dialog"><a><div data-testid="videoPlayer"><video src="blob:first"></video></div></a></div>',t.d.body);
  const e=t.api.entries().find(e=>e.video);assert.match(e.key,/^node:/);t.api.mountStage(e);if(changed)dialog.querySelector('video').src='blob:replacement';
  dialog.querySelector('a').href='/user/status/422/video/1';t.api.syncStage();
  if(changed){assert.match(t.api.stage.key,/^node:/);assert.equal(t.api.likeControl(),null);}
  else {assert.equal(t.api.stage.key,'post:422');assert.equal(t.api.readCaption(t.api.stage).text,'media origin');}
 }
});
test('Remounted post without video detaches recycled still-mounted player and likes only original ID',async()=>{
 for(const known of [true,false]){
  const t=env();const reused=t.el('<div data-testid="tweet">'+header(831)+'<article><div data-testid="tweetText">Original video caption</div><div data-testid="videoPlayer"><video src="blob:before"></video></div></article>'+like()+'</div>');
  const oldVideo=reused.querySelector('video');const entry=t.selected(831);t.api.mountStage(entry);assert.ok(t.api.stage.video===oldVideo&&oldVideo.open);
  const oldButton=reused.querySelector('button');let wrong=0;oldButton.addEventListener('click',()=>wrong++);
  const oldStamp=reused.querySelector('time').closest('a');if(known)oldStamp.href='/user/status/832';else oldStamp.removeAttribute('href');
  reused.querySelector('[data-testid="tweetText"]').textContent='Recycled wrong caption';oldVideo.src='blob:new-post';
  const remount=t.el(normal(831,'Original post remounted')),right=remount.querySelector('button');let ok=0;right.addEventListener('click',()=>{ok++;right.dataset.testid='unlike';});
  t.advance(1000);t.api.syncStage();assert.ok(oldVideo.isConnected);assert.ok(!oldVideo.open&&!oldVideo.hasAttribute('data-xi-stage'));assert.equal(t.api.stage.video,null);assert.equal(t.api.stage.key,'post:831');
  assert.equal(t.caption().textContent,'Original post remounted');await t.api.toggleLike();assert.equal(ok,1);assert.equal(wrong,0);
 }
});
