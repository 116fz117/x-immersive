const assert = require('node:assert/strict');
const {env, header, like} = require('./userscript-fixture.cjs');

function setup() {
    const capture = new Map();
    const listeners = new WeakMap();
    let dispatch, runFrame;
    const t = env('/home', ({ctx, win, d}) => {
        const frames = new Map();
        let frameId = 0;
        ctx.requestAnimationFrame = win.requestAnimationFrame = fn => {frames.set(++frameId, fn);return frameId;};
        ctx.cancelAnimationFrame = win.cancelAnimationFrame = id => frames.delete(id);
        runFrame = () => {const work = [...frames.values()];frames.clear();work.forEach(fn => fn(ctx.performance.now()));};
        function target(n) {
            const byType = new Map();
            listeners.set(n, byType);
            n.addEventListener = (type, fn, opt) => {
                const values = byType.get(type) || [];
                byType.set(type, values.concat({fn, capture: opt === true || Boolean(opt?.capture), once: Boolean(opt?.once)}));
            };
            n.removeEventListener = (type, fn, opt) => {
                const cap = opt === true || Boolean(opt?.capture);
                byType.set(type, (byType.get(type) || []).filter(h => h.fn !== fn || h.capture !== cap));
            };
            n.hasPointerCapture = id => capture.get(id) === n;
            n.setPointerCapture = id => capture.set(id, n);
            n.releasePointerCapture = id => {if(capture.get(id)===n)capture.delete(id);};
            n.focus = () => {d.activeElement=n;};
            n.requestFullscreen = () => {d.fullscreenElement=n;dispatch(d,'fullscreenchange');return Promise.resolve();};
            return n;
        }
        const create = d.createElement.bind(d);
        d.createElement = tag => target(create(tag));
        [win,d,d.documentElement,d.body].forEach(target);
        d.exitFullscreen = () => {d.fullscreenElement=null;dispatch(d,'fullscreenchange');return Promise.resolve();};
        win.document = d;
        dispatch = (requested, type, options = {}) => {
            const id = options.pointerId ?? 2;
            const n = (/^pointer(?:move|up|cancel)$/.test(type) && capture.get(id)) || requested;
            const chain = [n];
            if(n!==win){
                if(n!==d){for(let p=n.parentElement;p;p=p.parentElement)chain.push(p);chain.push(d);}
                chain.push(win);
            }
            let stop = false, immediate = false;
            const ev = {type, target:n, currentTarget:n, pointerId:id, pointerType:'mouse', button:0, buttons:type==='pointerup'?0:1,
                isPrimary:true, cancelable:true, defaultPrevented:false, clientX:0, clientY:480, ...options,
                preventDefault(){this.defaultPrevented=true;}, stopPropagation(){stop=true;}, stopImmediatePropagation(){immediate=stop=true;},
                composedPath(){return chain;}};
            function invoke(at, cap) {
                ev.currentTarget=at;
                for(const rec of listeners.get(at)?.get(type)||[]){
                    if(rec.capture!==cap)continue;
                    rec.fn.call(at,ev);
                    if(rec.once)at.removeEventListener(type,rec.fn,{capture:cap});
                    if(immediate)break;
                }
            }
            for(const at of [...chain].reverse()){invoke(at,true);if(stop)break;}
            if(!stop)for(const at of chain){invoke(at,false);if(stop)break;}
            if(type==='pointerup'||type==='pointercancel'||type==='lostpointercapture')capture.delete(id);
            runFrame();
            return ev;
        };
    });
    const bar=t.api.hud.querySelector('.xi-seek');
    Object.assign(bar,{min:'0',max:'1000',step:'1',type:'range',clientWidth:800,offsetWidth:800});
    bar.getBoundingClientRect=()=>({left:100,right:900,top:470,bottom:490,width:800,height:20,x:100,y:470});
    function addVideo(id,currentTime=65,paused=true) {
        const article=t.el('<article>'+header(id)+'<div data-testid="tweetText">text</div><div data-testid="videoPlayer"><video></video></div>'+like()+'</article>');
        const v=article.querySelector('video');
        Object.assign(v,{src:'blob:video-'+id,readyState:4,duration:100,currentTime,paused,playbackRate:1,volume:1,muted:false,
            seekable:{length:1,start(){return 0;},end(){return 100;}},controls:false,play(){this.paused=false;return Promise.resolve();}});
        return {article,v,e:t.selected(id)};
    }
    const first=addVideo(101);
    t.api.mountStage(first.e);
    t.api.toggleFullscreen();
    return {...t,bar,first,addVideo,runFrame,dispatch,capture,
        x: pct=>100+8*pct, down(pct, extra={}){return dispatch(bar,'pointerdown',{clientX:this.x(pct),...extra});},
        move(pct,to=bar,extra={}){return dispatch(to,'pointermove',{clientX:this.x(pct),...extra});},
        up(pct,to=bar,extra={}){return dispatch(to,'pointerup',{clientX:this.x(pct),...extra});}};
}
const near=(value,expected,message)=>assert.ok(Math.abs(Number(value)-expected)<1.1, message+' ('+value+' vs '+expected+')');
const test = require('node:test');
test('Focused range keeps F bound to the current post and leaves editing and input-method keys alone', () => {
    const t = setup();
    const nativeLike = t.first.article.querySelector('[data-testid="like"]');
    let clicks = 0;
    nativeLike.click = () => {
        clicks++;
        nativeLike.dataset.testid = 'unlike';
    };
    const textbox = t.el('<input type="text">');
    textbox.focus();
    assert.equal(t.dispatch(textbox, 'keydown', {key:'f'}).defaultPrevented, false);
    t.bar.focus();
    assert.equal(t.dispatch(t.bar, 'keydown', {key:'f', isComposing:true}).defaultPrevented, false);
    assert.equal(t.dispatch(t.bar, 'keydown', {key:'ArrowRight'}).defaultPrevented, false);
    assert.equal(clicks, 0);
    assert.equal(t.dispatch(t.bar, 'keydown', {key:'f'}).defaultPrevented, true);
    assert.equal(clicks, 1);
});
test('Fullscreen owns the seek bar, exit and re-entry retain the working control',()=>{
    const t=setup();assert.ok(t.d.fullscreenElement?.contains(t.bar),'range is outside fullscreen element');
    const parent=t.api.stage.video.parentElement;
    t.down(40);t.up(40);near(t.first.v.currentTime,40,'initial seek');
    t.api.toggleFullscreen();assert.equal(t.d.fullscreenElement,null);assert.ok(t.bar.isConnected);
    t.api.toggleFullscreen();assert.ok(t.d.fullscreenElement.contains(t.bar));
    t.down(70);t.up(70);near(t.first.v.currentTime,70,'re-entered fullscreen seek');assert.equal(t.api.stage.video.parentElement,parent);
});
test('Forward and backward drags preview through HUD updates and commit on release',()=>{
    for(const [from,to,paused] of [[12,83,false],[80,18,true]]){
        const t=setup(),v=t.first.v;v.currentTime=from;v.paused=paused;t.api.updateHud();
        t.down(from);t.move(to);t.advance(600);t.api.syncStage();t.runFrame();
        near(Number(t.bar.value)/10,to,'display follows active drag');
        assert.match(t.api.hud.querySelector('.xi-time').textContent,new RegExp(to>60?'1:2[23]':'0:1[78]'));
        near(v.currentTime,from,'video position before release');
        t.up(to);near(v.currentTime,to,'committed position');assert.equal(v.paused,paused,'play/pause state changed');
    }
});
test('Release outside clamps to both endpoints and ignores an unrelated second pointer',()=>{
    for(const [p,last] of [[150,100],[-20,0]]){
        const t=setup();t.down(55);t.move(70,t.bar,{pointerId:7,isPrimary:false});t.up(70,t.bar,{pointerId:7,isPrimary:false});
        near(t.first.v.currentTime,65,'unexpected seek by unrelated pointer');t.move(p,t.d.body);t.up(p,t.d.body);
        near(t.first.v.currentTime,last,'outside release');assert.equal(t.capture.size,0);
    }
});
test('Pointer cancellation, capture loss, window blur, and fullscreen transition discard the pending seek',()=>{
    for(const action of ['pointercancel','lostpointercapture','blur','fullscreenchange']){
        const t=setup();t.down(65);t.move(91);
        if(action==='blur')t.dispatch(t.win,action);else if(action==='fullscreenchange')t.api.toggleFullscreen();else t.dispatch(t.bar,action);
        t.up(91,t.d.body);t.api.updateHud();near(t.first.v.currentTime,65,action+' changed playback');near(Number(t.bar.value)/10,65,action+' left stale preview');
        t.down(26);t.up(26);near(t.first.v.currentTime,26,action+' prevented next drag');
    }
});
test('Pending seek never commits to the next selected post or a replacement player',()=>{
    for(const why of ['navigation','replacement']){
        const t=setup();const next=t.addVideo(102,11);t.down(65);t.move(92);
        let v=next.v;
        if(why==='navigation')t.api.mountStage(next.e);
        else{
            const player=t.first.v.parentElement;t.first.v.remove();v=t.d.createElement('video');player.append(v);
            Object.assign(v,{src:'blob:new',readyState:4,duration:100,currentTime:11,paused:true,playbackRate:1,volume:1});
            t.api.syncStage();
        }
        t.up(92,t.d.body);assert.equal(t.api.stage.video,v);
        near(v.currentTime,11,why+' affected new video');near(t.first.v.currentTime,65,why+' affected old video');
    }
});
test('Backward seek overrides pending and active prefetch playback snapshots',()=>{
    for(const active of [false,true]){
        const t=setup();const sc=t.api.timelineScroll(t.api.stage.anchor);
        if(active)t.api.startProbe(sc,t.api.entries());
        else {t.api.stage.resumeAfterProbe={v:t.first.v,time:65,playing:false,rate:1,volume:1,muted:false};t.api.stage.resumeAt=0;}
        t.down(65);t.move(12);t.up(12);t.advance(2000);
        t.api.restoreProbePlayback();near(t.first.v.currentTime,12,'stale snapshot restored over user seek');
        assert.ok(!t.api.stage.prefetchProbe,'active probe remained on drag');
    }
});
test('Keyboard and assistive range input still seek without a pointer drag',()=>{
    const t=setup();t.api.stage.resumeAfterProbe={v:t.first.v,time:65,rate:1,volume:1,playing:false};t.api.stage.resumeAt=0;
    t.bar.value='330';t.dispatch(t.bar,'input');near(t.first.v.currentTime,33,'native range input');
    t.api.restoreProbePlayback();near(t.first.v.currentTime,33,'pending snapshot overrode completed native seek');
});
test('Lost pointer-capture support still allows release outside the track within the window',()=>{
    const t=setup();t.bar.setPointerCapture=()=>{throw new Error('No pointer capture');};
    t.down(64);t.move(80,t.d.body);t.up(5,t.d.body);near(t.first.v.currentTime,5,'fallback window release');
});
test('Changing the source on the same node or navigating away during a drag discards the release',()=>{
    for(const action of ['source','route']){
        const t=setup();t.down(65);t.move(92);
        if(action==='source')t.first.v.src='blob:different';else t.d.location.pathname='/different';
        t.up(92);near(t.first.v.currentTime,65,action+' reused an obsolete gesture');
    }
});
test('An originally playing video that ends mid-drag resumes from the rewound position',()=>{
    const t=setup(),v=t.first.v;v.paused=false;v.currentTime=99;t.down(99);t.move(23);
    v.ended=true;v.paused=true;v.currentTime=100;t.up(23);
    v.ended=false;t.dispatch(v,'seeked');near(v.currentTime,23,'rewind after ended');assert.ok(!v.paused);
});
