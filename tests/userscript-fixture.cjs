const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {makeDoc, El} = require('./regression-dom.cjs');

const filename = path.join(__dirname, '..', 'x-immersive.user.js');
const original = fs.readFileSync(filename, 'utf8');
// Expose internals only in the test VM. The file Tampermonkey installs stays untouched.
const testAPI = `
    globalThis.api = {
        entries, bestVideoEntry, articleFor, makeEntry, ownStatusId, readCaption, updateCaption, updateLike,
        toggleLike, likeControl, likeState, nativeLike, mountStage, syncStage, cacheEntries,
        dispatch, resetTimeline, previewCache, routeKey, updateHud, restoreProbePlayback,
        startProbe, timelineScroll, maybePrefetch, toggleFullscreen, exitStage, hud,
        get stage(){return stage},
        activate(entry){
            stage = {...entry, feedScope:scope(), feedRoute:routeKey(), captionAt:0};
            return stage;
        }
    };
`;
const end = /\}\)\(\);\s*$/;
if (!end.test(original)) throw new Error('Could not find the end of the userscript wrapper');
const program = new vm.Script(original.replace(end, () => testAPI + '})();'), {filename});

function env(pathname = '/home', configure) {
    const d = makeDoc();
    d.location = new URL(pathname, 'https://x.com');
    const feed = d.createElement('main');
    feed.setAttribute('data-testid','primaryColumn');
    d.body.append(feed);
    let now = 100000;
    const handlers = new Map();
    const win = {
        location: d.location,
        scrollTo({top}) { this.scrollY = top; },
        addEventListener(type, callback) {
            if (!handlers.has(type)) handlers.set(type, []);
            handlers.get(type).push(callback);
        }
    };
    const ctx = {
        window: win, document: d, location: d.location, URL, console,
        performance: {now: () => now}, innerWidth: 1200, innerHeight: 800,
        getComputedStyle: element => ({...element.style, overflowY:'visible', display:'block', visibility:'visible'}),
        // Timers advance quickly but preserve the script's elapsed-time checks.
        setTimeout: (fn, ms) => setTimeout(() => {now += ms; fn();}, 0),
        clearTimeout, setInterval() {},
        Node: {TEXT_NODE:3, ELEMENT_NODE:1, DOCUMENT_POSITION_FOLLOWING:4},
        HTMLElement:El, Element:El, HTMLVideoElement:class Video {},
        HTMLAnchorElement:class Link {}, HTMLButtonElement:class Button {},
        MutationObserver:class {observe() {} disconnect() {}},
        GM_getValue: (key, fallback) =>
            ['previews','overlayPreviews','preload','autoplay'].includes(key) ? false : fallback,
        GM_setValue() {}, GM_addStyle() {}, GM_registerMenuCommand() {}
    };
    configure?.({ctx, d, win, handlers});
    program.runInNewContext(ctx);
    const api = ctx.api;
    return {
        api, d, feed, win, handlers,
        el(html, parent = feed) {
            const wrapper = d.createElement('div');
            wrapper.innerHTML = html;
            const child = wrapper.firstElementChild;
            parent.append(child);
            return child;
        },
        selected: id => api.entries().find(entry => entry.key === 'post:' + id),
        caption: () => api.hud.querySelector('.xi-caption-text'),
        advance: ms => {now += ms;}
    };
}

const header = id => `<div data-testid="User-Name"><a href="/user">User</a><a href="/user/status/${id}"><time>12h</time></a></div>`;
const like = (id = 'like', label = '') => '<div role="group"><button ' +
    (id ? `data-testid="${id}" ` : '') + (label ? `aria-label="${label}"` : '') + '>4</button></div>';
const normal = (id, text = 'abc') => `<article>${header(id)}<div data-testid="tweetText">${text}</div>${like()}</article>`;
module.exports = {env, header, like, normal};
