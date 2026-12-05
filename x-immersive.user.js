// ==UserScript==
// @name         X 沉浸式帖子浏览器 5.8
// @name:zh-CN   X 沉浸式帖子浏览器
// @name:en      X Immersive
// @namespace    local.x.immersive.video
// @version      5.9.2
// @description  在 X 时间线上全屏浏览视频、图片和文字。支持左手切帖和点赞、原帖正文、进度拖动和后续帖子预览。
// @description:en  Browse posts, videos and photos on X with one-handed shortcuts, captions, a seek bar and a preview queue.
// @match        https://x.com/*
// @match        https://*.x.com/*
// @match        https://twitter.com/*
// @match        https://*.twitter.com/*
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
    'use strict';
    const root = document.documentElement;
    const $ = (s, p = document) => p.querySelector(s);
    const $$ = (s, p = document) => [...p.querySelectorAll(s)];
    const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const FITS = ['contain', 'cover', 'fill'];
    const FIT_NAMES = { contain: '原比例', cover: '裁剪铺满', fill: '拉伸铺满' };
    const PLAYER = '[data-testid="videoPlayer"], [data-testid="videoComponent"], [data-testid="videoPlayerContainer"]';
    const playback = new WeakMap();
    const RETRY_WINDOW = 12000, MAX_RETRIES = 8, RETRY_DELAY = 900;
    const ARTICLE = 'article, [role="article"]';
    const TWEET = '[data-testid="tweet"]';
    const CELL = '[data-testid="cellInnerDiv"]';
    const POST = ARTICLE+', '+TWEET+', '+CELL;
    const QUOTE = 'blockquote, [data-testid="quoteTweet"], [data-testid="quotedTweet"]';
    const postIds = new WeakMap(); let nextId = 1;
    const settings = {
        clean: GM_getValue('clean', true),
        autoplay: GM_getValue('autoplay', true),
        autoNext: GM_getValue('autoNext', false),
        fit: GM_getValue('fit', 'contain'),
        captionMode: GM_getValue('captionMode', GM_getValue('caption', true) ? 'rail' : 'hidden'),
        previews: GM_getValue('previews', true),
        overlayPreviews: GM_getValue('overlayPreviews', true),
        preload: GM_getValue('preload', true),
        width: clamp(Number(GM_getValue('width', 1200)) || 1200, 600, 2400),
    };
    if (!FITS.includes(settings.fit)) settings.fit = 'contain';
    const PREVIEW_LIMIT=8, PRELOAD_COOLDOWN=1800, CACHE_LIMIT=240;
    const previewCache=new Map(); let timelineKeys=[], cacheRoute="";
    const observedKeys=new WeakMap();
    const MODES = ['rail','overlay','hidden'];
    const MODE_NAMES = {rail:'独立侧栏',overlay:'透明文案',hidden:'纯媒体'};
    if(!MODES.includes(settings.captionMode))settings.captionMode='rail';
    let stage = null, busy = false, ticket = 0, wheelStamp = 0;
    let toastTimer, seekDrag = null;

    GM_addStyle(`
    html.xi-clean:has([data-testid="primaryColumn"]) header[role="banner"],
    html.xi-clean:has([data-testid="primaryColumn"]) [data-testid="sidebarColumn"] {display:none!important}
    html.xi-clean main[role="main"]:has([data-testid="primaryColumn"]) {
        width:100%!important;max-width:none!important;flex:1!important;align-items:center!important;
    }
    html.xi-clean main[role="main"] div:has([data-testid="primaryColumn"]) {
        max-width:none!important;min-width:0!important;
    }
    html.xi-clean main[role="main"] div:has(> [data-testid="primaryColumn"]) {
        width:100%!important;max-width:none!important;justify-content:center!important;
    }
    html.xi-clean [data-testid="primaryColumn"] {
        width:min(var(--xi-width,1200px),100%)!important;max-width:min(var(--xi-width,1200px),100%)!important;
        flex:0 1 auto!important;min-width:0!important;margin-inline:auto!important;
    }
    /* 放大实际视频，不搬动 X 的 video 节点。 */
    video[data-xi-stage]:popover-open {
        position:fixed!important;inset:0!important;margin:0!important;padding:0!important;border:0!important;
        width:calc(100vw - var(--xi-rail-w,0px))!important;
        height:calc(100dvh - var(--xi-rail-h,0px) - var(--xi-control-h,0px))!important;
        right:auto!important;bottom:auto!important;min-width:0!important;min-height:0!important;
        max-width:none!important;max-height:none!important;box-sizing:border-box!important;
        transform:none!important;translate:none!important;rotate:none!important;scale:none!important;
        opacity:1!important;visibility:visible!important;display:block!important;
        background:#000!important;border-radius:0!important;object-fit:var(--xi-fit,contain)!important;
        object-position:center!important;pointer-events:auto!important;cursor:pointer!important;
    }
    video[data-xi-stage]::backdrop {background:#000!important}
    html.xi-stage,html.xi-stage body {overscroll-behavior:none!important}
    #xi-launch,#xi-hud,#xi-toast {
        font-family:system-ui,-apple-system,'Segoe UI','Microsoft YaHei','PingFang SC','Noto Sans CJK SC',sans-serif!important;
        color:#f4f6fa!important;box-sizing:border-box!important;line-height:1.35!important;
    }
    #xi-launch {position:fixed;right:18px;bottom:105px;z-index:2147483646;display:flex;gap:6px;align-items:center;
        padding:5px;border:1px solid #ffffff26;border-radius:12px;background:#16191eee;box-shadow:0 5px 24px #0007}
    #xi-launch button,#xi-hud button {font:inherit!important;color:#f7f8fa!important;background:#ffffff17!important;
        border:1px solid #ffffff18!important;border-radius:8px!important;padding:7px 10px!important;
        cursor:pointer!important;white-space:nowrap!important;min-height:32px!important;}
    #xi-launch button:hover,#xi-hud button:hover {background:#ffffff30!important}
    html.xi-stage #xi-launch {display:none!important}
    #xi-hud:popover-open {position:fixed!important;inset:0!important;width:100vw!important;height:100dvh!important;
        max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;
        overflow:visible!important;background:transparent!important;pointer-events:none!important;}
    #xi-hud.xi-loading:popover-open {background:#000d!important}
    /* Independent reading rail: video, controls, and post details never overlap. */
    html {--xi-rail-w:0px;--xi-rail-h:0px;--xi-control-h:102px;--xi-rail-size:clamp(320px,25vw,430px)}
    html.xi-caption-on {--xi-rail-w:var(--xi-rail-size)}
    html.xi-controls-off {--xi-control-h:0px}
    #xi-hud.xi-hide-controls > .xi-top,#xi-hud.xi-hide-controls > .xi-bottom,
    #xi-hud.xi-hide-controls > .xi-side {display:none!important}
    #xi-hud .xi-top,#xi-hud .xi-bottom,#xi-hud .xi-side {position:absolute;pointer-events:auto;display:flex;gap:8px;align-items:center;box-sizing:border-box}
    #xi-hud .xi-top {left:12px;right:calc(var(--xi-rail-w) + 12px);top:12px;justify-content:space-between;pointer-events:none}
    #xi-hud .xi-top button,#xi-hud .xi-brand {pointer-events:auto}
    #xi-hud .xi-brand {font-size:10px;letter-spacing:1.6px;font-weight:700;color:#b6bdc8;background:#111318b8;padding:8px 10px;border-radius:8px}
    #xi-hud .xi-side {right:12px;top:42%;flex-direction:column}
    html.xi-caption-on #xi-hud .xi-side {display:none!important}
    #xi-hud .xi-bottom {left:0;bottom:var(--xi-rail-h);width:calc(100% - var(--xi-rail-w));height:var(--xi-control-h);
        flex-direction:column;justify-content:center;padding:10px 20px;background:#111318;border-top:1px solid #ffffff16;box-sizing:border-box}
    #xi-hud .xi-row {display:flex;align-items:center;gap:7px;width:100%;flex-wrap:wrap}
    #xi-hud .xi-grow {flex:1}
    #xi-hud .xi-seek {width:100%;height:22px;min-height:22px;margin:0;box-sizing:border-box;direction:ltr;
        accent-color:#1d9bf0;cursor:pointer;pointer-events:auto!important;touch-action:none;user-select:none}
    #xi-hud .xi-time {font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}
    #xi-hud .xi-help {font-size:10px;color:#9098a4;text-align:center;white-space:normal}
    #xi-hud .xi-caption {position:absolute;right:0;top:0;bottom:0;width:var(--xi-rail-w);height:100%;
        display:flex;flex-direction:column;background:#0d0f12;border-left:1px solid #ffffff18;pointer-events:auto;
        box-sizing:border-box;text-align:left;overflow:hidden}
    #xi-hud .xi-caption[hidden] {display:none!important}
    #xi-hud .xi-rail-header {display:flex;align-items:center;justify-content:space-between;gap:8px;
        padding:16px 20px;border-bottom:1px solid #ffffff12;flex:none}
    #xi-hud .xi-rail-title {font-size:14px;font-weight:650;letter-spacing:.3px}
    #xi-hud .xi-rail-header button {background:transparent!important;border:0!important;font-size:18px!important;color:#aab3be!important;padding:3px 9px!important}
    #xi-hud .xi-rail-scroll {padding:22px 20px;overflow:auto;flex:1;min-height:0;min-width:0;scrollbar-width:thin;overscroll-behavior:contain}
    #xi-hud .xi-caption-head {display:flex;align-items:flex-start;gap:12px;min-width:0;margin-bottom:18px}
    #xi-hud .xi-avatar {width:46px!important;height:46px!important;flex:0 0 46px;object-fit:cover;border-radius:50%;background:#25282d}
    #xi-hud .xi-avatar[hidden] {display:none!important}
    #xi-hud .xi-author {flex:1;min-width:0;color:#e7e9ea;font-size:15px;line-height:1.45;overflow-wrap:anywhere}
    #xi-hud .xi-author-native {max-width:100%!important;min-width:0!important;white-space:normal!important}
    #xi-hud .xi-author-native [dir] {white-space:normal!important;text-overflow:clip!important;overflow:visible!important;min-width:0!important;max-width:100%!important}
    #xi-hud .xi-author-native a {min-width:0!important;max-width:100%!important;color:inherit}
    #xi-hud .xi-author-native time {color:#71767b}
    #xi-hud .xi-author-native svg[data-xi-verified] {width:18px!important;height:18px!important;flex:none!important;vertical-align:middle}
    #xi-hud .xi-time-extra {font-size:13px;color:#71767b;margin-top:3px}
    #xi-hud .xi-translation {font-size:13px;line-height:1.55;color:#9098a4;margin:0 0 9px;overflow-wrap:anywhere}
    #xi-hud .xi-translation:empty {display:none}
    #xi-hud .xi-translation svg {width:17px!important;height:17px!important;vertical-align:middle}
    #xi-hud .xi-caption-text {white-space:pre-wrap;overflow-wrap:anywhere;min-width:0;font-size:16px;line-height:1.65;user-select:text;color:#e7e9ea}
    #xi-hud .xi-caption-text.xi-empty {color:#9098a4;font-size:13px}
    #xi-hud .xi-caption-text img {max-width:100%;height:auto}
    #xi-hud [data-xi-more] {display:block;margin-top:6px;color:#59b9f7!important}
    #xi-hud .xi-caption a {color:#1d9bf0;text-decoration:none}
    #xi-hud .xi-caption a:hover {text-decoration:underline}
    #xi-hud .xi-caption [data-xi-translate-control] {color:#1d9bf0!important;background:transparent!important;border:0!important;
        border-radius:0!important;padding:0!important;min-height:0!important;font-size:inherit!important;white-space:normal!important;cursor:pointer!important}
    #xi-hud .xi-caption [data-xi-translate-control]:hover {text-decoration:underline!important;background:transparent!important}
    #xi-hud .xi-rail-footer {display:flex;flex-direction:column;gap:10px;padding:16px 20px;border-top:1px solid #ffffff12;flex:none}
    #xi-hud .xi-postlink {display:block;color:#1d9bf0!important;font-size:13px;text-decoration:none!important;padding:4px 0}
    #xi-hud .xi-postlink[hidden] {display:none!important}
    #xi-hud .xi-rail-nav {display:flex;gap:8px}
    #xi-hud .xi-rail-nav button {flex:1!important}
    @media(max-width:850px){
        html {--xi-control-h:126px}
        html.xi-caption-on {--xi-rail-w:0px;--xi-rail-h:clamp(180px,34dvh,310px)}
        html.xi-controls-off {--xi-control-h:0px}
        #xi-hud .xi-caption {top:auto;bottom:0;width:100%;height:var(--xi-rail-h);border-left:0;border-top:1px solid #ffffff18}
        #xi-hud .xi-rail-header {padding:6px 14px}
        #xi-hud .xi-rail-scroll {padding:10px 14px}
        #xi-hud .xi-caption-head {margin-bottom:8px}
        #xi-hud .xi-rail-footer {padding:6px 14px;flex-direction:row;align-items:center;justify-content:space-between}
        #xi-hud .xi-caption-text {font-size:14px}
        #xi-hud .xi-bottom {padding:8px 12px}
    }
    @media(max-width:600px){#xi-hud .xi-help{display:none}#xi-hud .xi-row{gap:4px}#xi-hud .xi-row button{padding:5px 7px!important}}
    #xi-toast:popover-open {position:fixed!important;top:66px!important;left:50%!important;right:auto!important;bottom:auto!important;
        transform:translateX(-50%)!important;max-width:calc(100vw - 40px);margin:0!important;padding:10px 16px!important;
        background:#20242bee!important;border:1px solid #ffffff24!important;border-radius:9px!important;pointer-events:none!important;}
    `);

    GM_addStyle(`
    html.xi-caption-overlay {--xi-rail-w:0px;--xi-rail-h:0px}
    html.xi-stage #xi-hud .xi-media {position:absolute;inset:0 auto auto 0;width:calc(100% - var(--xi-rail-w));height:calc(100% - var(--xi-rail-h) - var(--xi-control-h));background:#08090b;pointer-events:auto;display:flex;align-items:center;justify-content:center;overflow:hidden}
    #xi-hud .xi-media[hidden],#xi-hud .xi-status[hidden],#xi-hud .xi-previews[hidden],#xi-hud .xi-media-image[hidden],#xi-hud .xi-text-post[hidden],#xi-hud .xi-image-nav[hidden] {display:none!important}
    #xi-hud .xi-media-image {width:100%;height:100%;object-fit:var(--xi-fit,contain);background:#08090b}
    #xi-hud .xi-text-post {width:min(760px,90%);max-height:82%;overflow:auto;padding:clamp(18px,4vw,50px);box-sizing:border-box;white-space:pre-wrap;overflow-wrap:anywhere;font-size:clamp(19px,2.25vw,34px);line-height:1.65;user-select:text;color:#edf0f4;scrollbar-width:thin}
    #xi-hud .xi-text-post a {color:#1d9bf0}
    #xi-hud .xi-status {position:absolute;left:calc((100% - var(--xi-rail-w))/2);top:calc((100% - var(--xi-rail-h) - var(--xi-control-h))/2);transform:translate(-50%,-50%);z-index:1;max-width:min(85%,480px);text-align:center;padding:14px 18px;border:1px solid #ffffff20;border-radius:12px;background:#11151be6;pointer-events:none;font-size:14px;color:#d6dce5}
    #xi-hud .xi-image-nav {position:absolute;bottom:14px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;background:#11151bd9;padding:6px;border-radius:10px}
    #xi-hud .xi-caption-text img,#xi-hud .xi-text-post img,#xi-hud .xi-author-native img,#xi-hud .xi-translation img {width:1.15em!important;height:1.15em!important;max-width:1.15em!important;max-height:1.15em!important;min-width:0!important;min-height:0!important;object-fit:contain!important;vertical-align:-.15em!important;display:inline-block!important;flex:none!important;margin:0 .04em!important}
    #xi-hud .xi-caption-text svg {max-width:1.2em!important;max-height:1.2em!important}
    #xi-hud .xi-caption-head {margin-bottom:10px}
    #xi-hud .xi-rail-scroll {flex:0 1 auto;max-height:42%;padding:18px 18px 12px}
    #xi-hud .xi-rail-footer {padding:10px 18px;gap:7px;order:1}
    #xi-hud .xi-rail-nav {display:none}
    #xi-hud .xi-actions {display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    #xi-hud button[data-liked="true"] {color:#ff548e!important;background:#f9188020!important;border-color:#f918804d!important}
    #xi-hud button:disabled {opacity:.45!important;cursor:default!important}
    #xi-hud .xi-previews {order:2;flex:1 1 0;min-height:0;display:flex;flex-direction:column;border-top:1px solid #ffffff18;padding:12px 12px 8px;overflow:hidden}
    #xi-hud .xi-preview-head {display:flex;align-items:center;justify-content:space-between;padding:0 5px 8px;color:#d5dbe2;font-size:13px;font-weight:650}
    #xi-hud .xi-preview-list {min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;display:flex;flex-direction:column;gap:7px}
    #xi-hud .xi-preview-card {display:flex!important;align-items:center;gap:9px;text-align:left!important;padding:7px!important;width:100%;min-height:66px!important;white-space:normal!important;background:#ffffff06!important;border:1px solid #ffffff0c!important}
    #xi-hud .xi-preview-card:hover {background:#ffffff14!important}
    #xi-hud .xi-preview-thumb {width:92px;height:60px;flex:0 0 92px;object-fit:cover;border-radius:6px;background:#252930;color:#9aa5b2;display:flex;align-items:center;justify-content:center;font-size:12px;overflow:hidden}
    #xi-hud .xi-preview-copy {min-width:0;flex:1;display:flex;flex-direction:column;gap:4px}
    #xi-hud .xi-preview-copy strong,#xi-hud .xi-preview-copy span {overflow:hidden;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}
    #xi-hud .xi-preview-copy strong {font-size:12px;font-weight:650;color:#eef0f3;-webkit-line-clamp:1}
    #xi-hud .xi-preview-copy span {font-size:11px;color:#a3adb9}
    #xi-hud .xi-preview-empty {padding:10px 5px;font-size:12px;color:#8f99a5}
    html.xi-caption-overlay #xi-hud .xi-caption .xi-rail-header {display:none!important}
    html.xi-caption-overlay #xi-hud .xi-caption[data-kind="text"] .xi-rail-scroll {max-height:90px}
    #xi-hud .xi-caption[data-kind="text"] .xi-caption-text {display:none}
    html.xi-controls-off #xi-hud .xi-status {max-width:70%}
    @media(max-width:850px){
      html.xi-caption-overlay {--xi-rail-h:0px}
      #xi-hud .xi-caption:not([data-mode="overlay"]) .xi-rail-scroll {max-height:60%;padding:8px 14px}
      #xi-hud .xi-caption:not([data-mode="overlay"]) .xi-previews {min-height:48px;padding:5px 10px}
      #xi-hud .xi-caption:not([data-mode="overlay"]) .xi-preview-list {flex-direction:row}
      #xi-hud .xi-caption:not([data-mode="overlay"]) .xi-preview-card {width:200px;flex:0 0 200px}
    }
    `);
    GM_addStyle(`
    #xi-hud .xi-top-actions {display:flex;gap:6px;align-items:center;justify-content:flex-end;flex-wrap:wrap;min-width:0;pointer-events:none}
    #xi-hud .xi-top-actions button {pointer-events:auto;background:#111318a8!important;min-height:30px!important}
    #xi-hud button[data-cmd="auto-next"][aria-pressed="true"] {color:#9bd8ff!important;border-color:#1d9bf088!important}
    #xi-hud button[hidden] {display:none!important}
    /* 5.4: one lower-third, no opaque floating cards. The video fills the viewport. */
    /* Full-bleed media with two small edge docks. No full-width dimming layer. */
    html.xi-caption-overlay {--xi-edge:clamp(10px,1.15vw,22px);--xi-control-h:62px;--xi-queue-w:min(350px,43vw);--xi-queue-open-w:min(560px,47vw)}
    html.xi-caption-overlay.xi-controls-off {--xi-control-h:0px}
    html.xi-caption-overlay video[data-xi-stage]:popover-open {height:100dvh!important;width:100vw!important}
    html.xi-caption-overlay #xi-hud .xi-media {height:100%;width:100%;z-index:0}
    html.xi-caption-overlay #xi-hud::before {content:none!important;display:none!important}
    html.xi-caption-overlay #xi-hud .xi-caption {left:var(--xi-edge);right:auto;top:auto;bottom:calc(var(--xi-control-h) + var(--xi-edge));width:min(395px,43vw);height:auto;max-height:none;border:0;border-radius:12px;background:#080b104d;box-shadow:none;backdrop-filter:none;overflow:hidden;text-shadow:0 1px 3px #000,0 0 7px #000;pointer-events:none;z-index:2;transition:background .16s ease}
    html.xi-caption-overlay #xi-hud .xi-caption:hover,html.xi-caption-overlay #xi-hud .xi-caption:focus-within,html.xi-caption-overlay #xi-hud.xi-caption-expanded .xi-caption {background:#090b10db}
    html.xi-caption-overlay #xi-hud .xi-rail-scroll {max-height:122px;padding:8px 10px 2px;overflow:auto;pointer-events:auto;scrollbar-width:thin;background:none}
    html.xi-caption-overlay #xi-hud .xi-caption-head {gap:8px;margin-bottom:4px;align-items:center}
    html.xi-caption-overlay #xi-hud .xi-avatar {width:28px!important;height:28px!important;flex-basis:28px}
    html.xi-caption-overlay #xi-hud .xi-author {font-size:12px;line-height:1.25;color:#fff!important}
    html.xi-caption-overlay #xi-hud .xi-author-native * {text-shadow:0 1px 3px #000}
    html.xi-caption-overlay #xi-hud .xi-author-native time {color:#cbd0d6!important}
    html.xi-caption-overlay #xi-hud .xi-caption-text {font-size:13px;line-height:1.45;color:#fff!important;max-height:2.95em;overflow:hidden}
    html.xi-caption-overlay #xi-hud .xi-translation,html.xi-caption-overlay #xi-hud .xi-time-extra {color:#e0e4eb!important;font-size:10px;margin:2px 0 3px}
    html.xi-caption-overlay #xi-hud .xi-caption:hover .xi-rail-scroll,html.xi-caption-overlay #xi-hud .xi-caption:focus-within .xi-rail-scroll,html.xi-caption-overlay #xi-hud.xi-caption-expanded .xi-rail-scroll {max-height:min(34dvh,330px)}
    html.xi-caption-overlay #xi-hud .xi-caption:hover .xi-caption-text,html.xi-caption-overlay #xi-hud .xi-caption:focus-within .xi-caption-text,html.xi-caption-overlay #xi-hud.xi-caption-expanded .xi-caption-text {max-height:none;overflow:visible}
    html.xi-caption-overlay #xi-hud .xi-rail-footer {display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:6px;border:0;padding:2px 10px 7px;background:none;pointer-events:none;flex-wrap:wrap}
    html.xi-caption-overlay #xi-hud .xi-actions {gap:4px;flex-wrap:wrap}
    html.xi-caption-overlay #xi-hud .xi-rail-footer a,html.xi-caption-overlay #xi-hud .xi-rail-footer button {pointer-events:auto;font-size:10px!important;padding:3px 5px!important;min-height:22px!important;border-radius:6px!important}
    html.xi-caption-overlay #xi-hud .xi-rail-footer button {background:#0005!important;border-color:#ffffff24!important}
    html.xi-caption-overlay #xi-hud .xi-bottom {padding:6px var(--xi-edge);background:none!important;border:0;z-index:3;gap:4px;pointer-events:none}
    html.xi-caption-overlay #xi-hud .xi-bottom .xi-row,html.xi-caption-overlay #xi-hud .xi-bottom .xi-seek {pointer-events:auto}
    html.xi-caption-overlay #xi-hud .xi-bottom button {min-height:25px!important;padding:4px 7px!important;background:#080b1088!important;font-size:11px!important}
    html.xi-caption-overlay #xi-hud .xi-bottom .xi-help {display:none!important}
    html.xi-caption-overlay #xi-hud .xi-time,html.xi-caption-overlay #xi-hud .xi-rate {text-shadow:0 1px 4px #000}
    html.xi-caption-overlay #xi-hud .xi-side {right:var(--xi-edge);top:auto;bottom:calc(var(--xi-control-h) + var(--xi-edge));flex-direction:row;z-index:3}
    html.xi-caption-overlay #xi-hud .xi-top {left:var(--xi-edge);right:var(--xi-edge);top:var(--xi-edge);z-index:4}
    html.xi-caption-overlay #xi-hud .xi-brand {background:#080b104d;color:#e1e5ea;padding:5px 7px;text-shadow:0 1px 4px #000}
    html.xi-caption-overlay #xi-hud .xi-top-actions button {min-height:25px!important;padding:4px 7px!important;font-size:11px!important;background:#080b1077!important}
    #xi-hud [data-cmd="caption-expand"],#xi-hud [data-cmd="queue-expand"] {display:none!important}
    html.xi-caption-overlay #xi-hud [data-cmd="caption-expand"],html.xi-caption-overlay #xi-hud [data-cmd="queue-expand"] {display:inline-flex!important}
    #xi-hud .xi-preview-card {position:relative}
    #xi-hud .xi-previews:not(.xi-floating) .xi-preview-card {display:grid!important;grid-template-columns:92px minmax(0,1fr);grid-template-rows:auto 1fr;column-gap:9px;row-gap:2px;align-items:start}
    #xi-hud .xi-previews:not(.xi-floating) .xi-preview-thumb {grid-column:1;grid-row:1/3}
    #xi-hud .xi-previews:not(.xi-floating) .xi-preview-role {grid-column:2;grid-row:1}
    #xi-hud .xi-previews:not(.xi-floating) .xi-preview-copy {grid-column:2;grid-row:2}
    #xi-hud .xi-preview-role {font-size:10px;line-height:1.15;font-weight:650;letter-spacing:.15px;color:#bac3cc;white-space:nowrap}
    #xi-hud .xi-preview-card[data-role="current"] {border-color:#1d9bf0!important;background:#1d9bf015!important}
    #xi-hud .xi-preview-card[data-role="current"] .xi-preview-role {color:#75c8ff}
    #xi-hud .xi-preview-card[data-offline="true"] .xi-preview-thumb {opacity:.76}
    #xi-hud .xi-preview-head {gap:8px}
    #xi-hud .xi-preview-count {font-size:10px;font-weight:500;color:#aeb8c2;text-align:right;line-height:1.3}
    #xi-hud > .xi-previews.xi-floating {position:absolute;right:var(--xi-edge);top:auto;bottom:calc(var(--xi-control-h) + var(--xi-edge));width:var(--xi-queue-w);height:auto;max-height:155px;padding:5px 7px 3px;box-sizing:border-box;flex:none;background:#080b104d;border:0;border-radius:12px;overflow:hidden;pointer-events:none;text-shadow:0 1px 3px #000,0 0 7px #000;z-index:2;transition:background .16s ease,width .16s ease}
    #xi-hud > .xi-previews.xi-floating:hover,#xi-hud > .xi-previews.xi-floating:focus-within,#xi-hud.xi-queue-expanded > .xi-previews.xi-floating {width:var(--xi-queue-open-w);background:#090b10db}
    #xi-hud > .xi-previews.xi-floating .xi-preview-head {padding:0 0 4px;color:#f4f6f9;font-size:10px;font-weight:650;pointer-events:auto;gap:4px;min-height:20px}
    #xi-hud > .xi-previews.xi-floating .xi-preview-count {font-size:9px;color:#e1e5eb}
    #xi-hud > .xi-previews.xi-floating [data-cmd="queue-expand"] {padding:2px 5px!important;min-height:19px!important;border-radius:5px!important;font-size:10px!important;background:#0005!important}
    #xi-hud > .xi-previews.xi-floating .xi-preview-list {flex-direction:row;align-items:stretch;min-height:0;overflow-x:auto;overflow-y:hidden;gap:5px;padding:1px 1px 4px;pointer-events:auto;scrollbar-width:thin;scrollbar-color:#ffffff66 transparent;scroll-snap-type:x proximity}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card {flex:0 0 clamp(55px,6vw,82px);width:clamp(55px,6vw,82px);display:flex!important;flex-direction:column;align-items:stretch;justify-content:flex-start;gap:2px;padding:0!important;min-height:0!important;background:none!important;border:0!important;border-radius:0!important;box-shadow:none!important;opacity:.86;white-space:normal!important;scroll-snap-align:start}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card:hover,#xi-hud > .xi-previews.xi-floating .xi-preview-card:focus-visible,#xi-hud > .xi-previews.xi-floating .xi-preview-card[data-role="current"] {opacity:1;background:none!important}
    #xi-hud > .xi-previews.xi-floating .xi-preview-thumb {width:100%;height:auto;aspect-ratio:16/9;flex:none;object-fit:cover;background:#151a21c9;border:1px solid #ffffff35;box-sizing:border-box;border-radius:5px;font-size:10px}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card[data-role="current"] .xi-preview-thumb {border:2px solid #1d9bf0;box-shadow:none}
    #xi-hud > .xi-previews.xi-floating .xi-preview-copy {display:none;gap:1px;flex:none;min-width:0;padding:0 1px}
    #xi-hud > .xi-previews.xi-floating:hover .xi-preview-copy,#xi-hud > .xi-previews.xi-floating:focus-within .xi-preview-copy,#xi-hud.xi-queue-expanded > .xi-previews.xi-floating .xi-preview-copy {display:flex}
    #xi-hud > .xi-previews.xi-floating .xi-preview-copy strong {font-size:10px;color:#f6f8fb!important;-webkit-line-clamp:1}
    #xi-hud > .xi-previews.xi-floating .xi-preview-copy span {font-size:9px;color:#e2e6ed!important;-webkit-line-clamp:1}
    #xi-hud > .xi-previews.xi-floating .xi-preview-role {font-size:9px;padding:0 1px}
    #xi-hud > .xi-previews.xi-floating .xi-preview-empty {flex:0 0 75px;align-self:center;font-size:9px;padding:3px;color:#d5dbe3}
    html.xi-floating-previews #xi-hud .xi-side {display:none!important}
    html.xi-caption-overlay #xi-hud .xi-media[data-kind="text"] .xi-text-post {max-height:72%;transform:none}
    @media(max-width:850px){
      html.xi-caption-overlay {--xi-edge:8px;--xi-control-h:92px;--xi-queue-w:min(42vw,260px);--xi-queue-open-w:min(54vw,350px)}
      html.xi-caption-overlay.xi-controls-off {--xi-control-h:0px}
      html.xi-caption-overlay #xi-hud .xi-caption {width:calc(100vw - 16px);max-width:380px}
      html.xi-floating-previews #xi-hud .xi-caption {width:calc(100vw - var(--xi-queue-open-w) - 24px);max-width:380px}
      html.xi-caption-overlay #xi-hud .xi-rail-scroll {max-height:100px}
      #xi-hud > .xi-previews.xi-floating .xi-preview-card {flex-basis:58px;width:58px}
    }
    @media(max-width:520px){html.xi-caption-overlay {--xi-queue-w:min(39vw,190px);--xi-queue-open-w:min(55vw,265px)}html.xi-caption-overlay #xi-hud .xi-brand {display:none}html.xi-caption-overlay #xi-hud .xi-rail-footer {gap:2px;padding-inline:4px}html.xi-caption-overlay #xi-hud .xi-rail-scroll {padding-inline:5px}html.xi-caption-overlay #xi-hud .xi-caption {font-size:11px}#xi-hud > .xi-previews.xi-floating .xi-preview-count {display:none}#xi-hud .xi-top-actions button {padding:4px 6px!important;font-size:11px!important}}
    @media(max-height:480px){html.xi-caption-overlay #xi-hud .xi-rail-scroll {max-height:75px}html.xi-caption-overlay #xi-hud .xi-caption:hover .xi-rail-scroll,html.xi-caption-overlay #xi-hud.xi-caption-expanded .xi-rail-scroll {max-height:30dvh}}
    `);
    // 5.7: slim right-edge queue; no opaque panels or white frames.
    GM_addStyle(`
    #xi-fullscreen-host {display:contents}
    #xi-fullscreen-host:fullscreen {display:block!important;position:fixed;inset:0;width:100vw!important;height:100dvh!important;margin:0!important;padding:0!important;background:#000!important;border:0!important;outline:0!important;box-shadow:none!important}
    #xi-fullscreen-host::backdrop {background:#000!important}
    html.xi-stage:fullscreen,html.xi-stage:has(#xi-fullscreen-host:fullscreen),html.xi-stage:has(#xi-fullscreen-host:fullscreen) body {background:#000!important}
    video[data-xi-stage]:popover-open,#xi-hud:popover-open,#xi-hud .xi-media-image,#xi-hud .xi-media {outline:none!important;border:0!important;box-shadow:none!important}
    #xi-hud .xi-caption,#xi-hud .xi-rail-header,#xi-hud .xi-rail-footer,#xi-hud .xi-previews,#xi-hud .xi-bottom {border-color:transparent!important}
    #xi-hud button,#xi-hud .xi-preview-thumb,#xi-hud .xi-status,#xi-toast:popover-open {border-color:transparent!important;box-shadow:none!important}
    #xi-hud button:focus-visible,#xi-hud a:focus-visible,#xi-hud input:focus-visible {outline:2px solid #1d9bf0!important;outline-offset:2px!important}
    html.xi-caption-overlay {--xi-queue-w:clamp(64px,5.3vw,92px);--xi-queue-open-w:clamp(210px,20vw,300px)}
    html.xi-caption-overlay #xi-hud .xi-caption,html.xi-floating-previews #xi-hud .xi-caption {width:min(395px,49vw);max-width:calc(100vw - var(--xi-queue-open-w) - 3 * var(--xi-edge));background:transparent;box-shadow:none;border:0!important}
    html.xi-caption-overlay #xi-hud .xi-caption:hover,html.xi-caption-overlay #xi-hud.xi-caption-expanded .xi-caption {background:#080b1077}
    #xi-hud > .xi-previews.xi-floating {left:auto;right:var(--xi-edge);top:50%;bottom:auto;transform:translateY(-50%);width:var(--xi-queue-w);max-height:min(46dvh,340px);height:auto;padding:0;gap:3px;overflow:hidden;background:transparent;border:0!important;border-radius:0;box-shadow:none;pointer-events:none;transition:width .16s ease;z-index:3}
    #xi-hud > .xi-previews.xi-floating:hover,#xi-hud > .xi-previews.xi-floating:focus-within {width:var(--xi-queue-w);background:transparent}
    #xi-hud.xi-queue-expanded > .xi-previews.xi-floating {width:var(--xi-queue-open-w);max-height:min(66dvh,570px);padding:8px;background:#080b1099;border-radius:9px}
    #xi-hud > .xi-previews.xi-floating .xi-preview-head {display:flex;flex-wrap:wrap;gap:2px;padding:0 0 4px;min-height:0;font-size:9px;line-height:1.2;pointer-events:auto;text-shadow:0 1px 3px #000,0 0 5px #000}
    #xi-hud > .xi-previews.xi-floating .xi-preview-head > span:first-child {display:none}
    #xi-hud > .xi-previews.xi-floating .xi-preview-count {flex:1;min-width:0;font-size:10px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:left}
    #xi-hud > .xi-previews.xi-floating [data-cmd="queue-expand"] {font-size:9px!important;padding:1px 3px!important;background:#0005!important;min-height:18px!important}
    #xi-hud > .xi-previews.xi-floating .xi-preview-list {display:flex;flex-direction:column;align-items:stretch;overflow-y:auto;overflow-x:hidden;scroll-snap-type:y proximity;scrollbar-width:none;gap:6px;padding:0 2px 2px;pointer-events:auto}
    #xi-hud > .xi-previews.xi-floating .xi-preview-list:hover {scrollbar-width:thin}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card {position:relative;flex:0 0 auto;width:100%;display:flex!important;flex-direction:column;gap:2px;min-height:0!important;padding:0!important;opacity:.66;background:none!important;border:0!important;box-shadow:none!important;scroll-snap-align:start}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card:hover,#xi-hud > .xi-previews.xi-floating .xi-preview-card:focus-visible,#xi-hud > .xi-previews.xi-floating .xi-preview-card[data-role="current"] {opacity:1}
    #xi-hud > .xi-previews.xi-floating .xi-preview-role {font-size:9px;line-height:1.15;padding:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #xi-hud > .xi-previews.xi-floating .xi-preview-thumb {width:100%;height:auto;aspect-ratio:16/9;flex:none;object-fit:cover;border:0!important;outline:0!important;border-radius:4px;box-shadow:none!important;background:#151a2188}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card[data-role="current"] .xi-preview-thumb {border:0!important;box-shadow:none!important}
    #xi-hud > .xi-previews.xi-floating .xi-preview-card[data-role="current"]::after {content:'';position:absolute;left:0;bottom:0;width:100%;height:2px;background:#1d9bf0;border-radius:1px;pointer-events:none}
    #xi-hud > .xi-previews.xi-floating .xi-preview-copy,#xi-hud > .xi-previews.xi-floating:hover .xi-preview-copy,#xi-hud > .xi-previews.xi-floating:focus-within .xi-preview-copy {display:none}
    #xi-hud.xi-queue-expanded > .xi-previews.xi-floating .xi-preview-head > span:first-child {display:inline}
    #xi-hud.xi-queue-expanded > .xi-previews.xi-floating .xi-preview-card {display:grid!important;grid-template-columns:82px minmax(0,1fr);grid-template-rows:auto 1fr;gap:2px 8px;padding:4px!important}
    #xi-hud.xi-queue-expanded > .xi-previews.xi-floating .xi-preview-thumb {grid-column:1;grid-row:1/3}
    #xi-hud.xi-queue-expanded > .xi-previews.xi-floating .xi-preview-role {grid-column:2;grid-row:1}
    #xi-hud.xi-queue-expanded > .xi-previews.xi-floating .xi-preview-copy {grid-column:2;grid-row:2;display:flex;min-width:0}
    #xi-hud > .xi-previews.xi-floating .xi-preview-empty {flex:0 0 auto;padding:4px 0;font-size:9px;overflow-wrap:anywhere}
    html.xi-stage.xi-caption-overlay #xi-toast:popover-open {top:auto!important;bottom:calc(var(--xi-control-h) + 12px)!important}
    @media(max-width:850px){html.xi-caption-overlay {--xi-queue-w:60px;--xi-queue-open-w:min(240px,43vw)}html.xi-caption-overlay #xi-hud .xi-caption {width:min(380px,66vw);max-width:calc(100vw - var(--xi-queue-w) - 24px)}#xi-hud > .xi-previews.xi-floating {max-height:42dvh}}
    @media(max-height:480px){#xi-hud > .xi-previews.xi-floating {max-height:48dvh}#xi-hud.xi-queue-expanded > .xi-previews.xi-floating {max-height:65dvh}}
    `);
    function previewsVisible() {
        return settings.captionMode==='rail'?settings.previews:settings.captionMode==='overlay'&&settings.overlayPreviews;
    }
    function applySettings() {
        root.classList.toggle('xi-clean', settings.clean);
        root.classList.toggle('xi-caption-on', settings.captionMode==='rail');
        root.classList.toggle('xi-caption-overlay', settings.captionMode==='overlay');
        root.classList.toggle('xi-floating-previews',settings.captionMode==='overlay'&&settings.overlayPreviews);
        root.style.setProperty('--xi-width', `${settings.width}px`);
        root.style.setProperty('--xi-fit', settings.fit);
    }
    applySettings();

    const fullHost=document.createElement('div');fullHost.id='xi-fullscreen-host';document.body.append(fullHost);
    const launch = document.createElement('div');
    launch.id = 'xi-launch';
    launch.innerHTML = '<button data-cmd="stage" title="进入沉浸模式 (T)">▶ 沉浸</button><button data-cmd="clean" title="切换宽屏布局 (Alt+Shift+X)">布局</button>';
    document.body.append(launch);
    const hud = document.createElement('div');
    hud.id = 'xi-hud'; hud.setAttribute('popover', 'manual');
    hud.innerHTML = `
      <div class="xi-media" hidden><img class="xi-media-image" alt="帖子图片" hidden><div class="xi-text-post" hidden></div><div class="xi-image-nav" hidden><button data-cmd="back">‹</button><span class="xi-image-count"></span><button data-cmd="forward">›</button></div></div>
      <div class="xi-status" role="status" hidden></div>
      <div class="xi-top"><div class="xi-brand">X &nbsp; IMMERSIVE 5.9.2</div><div class="xi-top-actions"><button data-cmd="auto-next" title="播完自动切到下一帖 (B)" aria-pressed="false">连播：关</button><button data-cmd="previews" title="切换播放队列 (V)">预览</button><button data-cmd="caption" title="侧栏 / 透明 / 隐藏 (C)">文案</button><button data-cmd="stage" title="退出 (Esc)">✕ 退出</button></div></div>
      <aside class="xi-caption" hidden aria-label="原帖信息">
        <div class="xi-rail-header"><span class="xi-rail-title">帖子</span><button data-cmd="caption" title="隐藏帖子信息 (C)" aria-label="隐藏帖子信息">×</button></div>
        <div class="xi-rail-scroll"><div class="xi-caption-head"><img class="xi-avatar" alt="" hidden><div class="xi-author">原帖信息</div></div><div class="xi-translation"></div><div class="xi-caption-text"></div></div>
        <div class="xi-rail-footer"><div class="xi-actions"><button data-cmd="like" title="点赞 / 取消 (F)">♡ 点赞</button><button data-cmd="follow" title="关注原帖作者 (Shift+F)">＋ 关注</button><button data-cmd="caption-expand" aria-pressed="false" title="展开全文 (Shift+C)">全文</button></div><a class="xi-postlink" target="_blank" rel="noopener noreferrer" hidden>查看原帖 ↗</a><div class="xi-rail-nav"><button data-cmd="prev" title="上一个 (W)">↑ 上一个</button><button data-cmd="next" title="下一个 (S)">↓ 下一个</button></div></div>
        <div class="xi-previews"><div class="xi-preview-head"><span>播放队列</span><span class="xi-preview-count"></span><button data-cmd="queue-expand" aria-pressed="false" title="展开预览 (Shift+V)；Shift+S 立即补充">展开</button></div><div class="xi-preview-list"></div></div>
      </aside>
      <div class="xi-side"><button data-cmd="prev" title="上一个 (W)">↑ 上一个</button><button data-cmd="next" title="下一个 (S)">↓ 下一个</button></div>
      <div class="xi-bottom">
        <input class="xi-seek" type="range" min="0" max="1000" value="0" aria-label="视频进度">
        <div class="xi-row"><button data-cmd="play">▶ 播放</button><button data-cmd="back">−5s</button><button data-cmd="forward">+5s</button><span class="xi-time">0:00 / 0:00</span><span class="xi-grow"></span><button data-cmd="like" title="点赞 / 取消 (F)">♡ 点赞</button><button data-cmd="mute">声音</button><button data-cmd="slower">−</button><span class="xi-rate">1×</span><button data-cmd="faster">+</button><button data-cmd="fit">原比例</button><button data-cmd="full" title="独立播放器全屏 (G)；Shift+G 可退出后用 F11">全屏</button></div>
        <div class="xi-help">W/S 帖子 · A/D 进度/图片 · 空格 暂停 · Q/E 倍速 · Shift+Q/E 音量 · R 静音 · F 点赞 · Shift+F 关注 · G 全屏 · Z 比例 · C 文案 · V 预览 · Shift+S 补充 · B 连播 · X 控件 · Esc 退出</div>
      </div>`;
    // Keep the interactive controls inside the element that enters fullscreen.
    // The video remains in X's player so the timeline can still preload posts.
    fullHost.append(hud);
    const seek = $('.xi-seek', hud);
    const previewPanel = $('.xi-previews',hud);
    const captionPanel = $('.xi-caption',hud);
    const toast = document.createElement('div');
    toast.id = 'xi-toast'; toast.setAttribute('popover', 'manual'); document.body.append(toast);

    function popOpen(el) { return el?.matches(':popover-open'); }
    function hide(el) { try { if (popOpen(el)) el.hidePopover(); } catch {} }
    function show(el) { try { if (!popOpen(el)) el.showPopover(); return !!popOpen(el); } catch { return false; } }
    function notify(message) {
        toast.textContent = message; hide(toast); show(toast);
        clearTimeout(toastTimer); toastTimer = setTimeout(() => hide(toast), 1800);
    }
    function toggleClean() {
        settings.clean = !settings.clean; GM_setValue('clean', settings.clean); applySettings();
        notify(settings.clean ? '极简宽屏已开启' : '原版布局已恢复');
    }
    function toggleAutoplay() {
        settings.autoplay = !settings.autoplay; GM_setValue('autoplay', settings.autoplay);
        if(!settings.autoplay){const v=currentVideo(),p=v&&state(v);if(p)p.retryUntil=0;}
        notify(settings.autoplay ? '自动播放已开启' : '自动播放已关闭');
    }
    function updateAutoNextButton() {
        const b=$('[data-cmd="auto-next"]',hud);
        b.textContent=settings.autoNext?'连播：开':'连播：关';
        b.setAttribute('aria-pressed',String(settings.autoNext));
    }
    function enforceAutoNextLoop() {
        const v=stage?.video;if(!v)return;
        if(settings.autoNext){
            if(!stage.loopObserver){
                const selected=stage;
                selected.loopBefore=v.loop;
                selected.loopObserver=new MutationObserver(()=>{
                    if(stage!==selected||stage.video!==v||!settings.autoNext)return;
                    if(v.loop){selected.loopBefore=true;v.loop=false;}
                });
                selected.loopObserver.observe(v,{attributes:true,attributeFilter:['loop']});
            }
            if(v.loop){stage.loopBefore=true;v.loop=false;}
        }else restoreAutoNextLoop();
    }
    function restoreAutoNextLoop(){
        if(!stage?.loopObserver)return;
        stage.loopObserver.disconnect();stage.loopObserver=null;
        if(stage.video)stage.video.loop=stage.loopBefore;
    }
    function toggleAutoNext(){
        settings.autoNext=!settings.autoNext;GM_setValue('autoNext',settings.autoNext);
        enforceAutoNextLoop();updateAutoNextButton();
        if(stage){stage.prefetchAt=0;stage.prefetchStalls=0;}
        notify(settings.autoNext?'连播已开启：视频播完自动切下一帖':'连播已关闭：保留 X 原有循环设置');
    }
    function cycleFit() {
        settings.fit = FITS[(FITS.indexOf(settings.fit) + 1) % FITS.length];
        GM_setValue('fit', settings.fit); applySettings(); updateHud(); notify(FIT_NAMES[settings.fit]);
    }
    function changeWidth() {
        const n = prompt('普通模式内容宽度（像素，600–2400）：', String(settings.width));
        if (n === null || !Number.isFinite(Number(n))) return;
        settings.width = clamp(Number(n), 600, 2400); GM_setValue('width', settings.width); applySettings();
        notify(`内容宽度 ${settings.width}px`);
    }

    function box(el) { return el.getBoundingClientRect(); }
    function visibleArea(el) {
        const r = box(el);
        return Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) *
               Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    }
    function scope() {
        if(stage?.feedScope&&(stage.feedScope===document||stage.feedScope.isConnected)&&stage.feedRoute===routeKey())return stage.feedScope;
        const dialogs = $$('[role="dialog"]').filter(d => visibleArea(d)>0 && $('video, '+PLAYER, d));
        if (dialogs.length) return dialogs.at(-1);
        return $('[data-testid="primaryColumn"]') || document;
    }
    const scrollIds=new WeakMap();let scrollIdNext=1;
    function scrollGeometry(el,doc){
        if(!scrollIds.has(el))scrollIds.set(el,scrollIdNext++);
        const r=el===doc?null:box(el),top=r?Math.max(0,r.top+el.clientTop):0;
        const bottom=r?Math.min(innerHeight,r.top+el.clientTop+el.clientHeight):innerHeight;
        return {el,doc,id:scrollIds.get(el),top,bottom,height:Math.max(1,bottom-top),origin:r?r.top+el.clientTop:0};
    }
    function scrollOptions(anchor=stage?.anchor){
        const doc=document.scrollingElement||root,feed=scope();
        const start=anchor?.isConnected?anchor:(feed===document?null:feed);
        const regular=[],clipped=[];
        for(let n=start;n&&n!==root;n=n.parentElement){
            if(n===doc||n===document.body)break;
            if(n.clientHeight<40||n.scrollHeight-n.clientHeight<8)continue;
            const overflow=getComputedStyle(n).overflowY;
            if(/auto|scroll|overlay/.test(overflow))regular.push(n);
            else if(overflow==='hidden'&&((feed!==document&&n.contains(feed))||n.scrollTop>0))clipped.push(n);
        }
        const out=[...regular,doc,...clipped];
        return [...new Set(out)].map(el=>scrollGeometry(el,doc));
    }
    function timelineScroll(anchor=stage?.anchor){const choices=scrollOptions(anchor);return choices.find(sc=>sc.height>40&&feedMax(sc)>8)||choices[0];}
    function feedY(sc){return sc.el===sc.doc?(window.scrollY||sc.el.scrollTop||0):sc.el.scrollTop;}
    function feedMax(sc){return Math.max(0,sc.el===sc.doc?Math.max(sc.doc.scrollHeight,root.scrollHeight,document.body?.scrollHeight||0)-innerHeight:sc.el.scrollHeight-sc.el.clientHeight);}
    function feedPosition(anchor,sc=timelineScroll(anchor)){return box(anchor).top-sc.origin+feedY(sc);}
    function feedTo(sc,y){
        const before=feedY(sc),target=clamp(Math.round(y),0,feedMax(sc));
        try{if(sc.el===sc.doc)window.scrollTo({top:target,behavior:'instant'});else sc.el.scrollTo({top:target,behavior:'instant'});}catch{sc.el.scrollTop=target;}
        if(Math.abs(feedY(sc)-target)>2)sc.el.scrollTop=target;
        return Math.abs(feedY(sc)-before);
    }
    function feedBy(sc,delta){return feedTo(sc,feedY(sc)+delta);}
    function refreshFeedGeometry(){
        if(!stage)return;
        if(stage.prefetchProbe)finishProbe('全屏或窗口尺寸变化',true);
        stage.prefetchAt=0;stage.prefetchStalls=0;stage.prefetchCount=-1;stage.prefetchStatus='';stage.previewAt=0;
        updatePreviews(true);
    }
    function postRoot(node) {
        const article=node?.closest(ARTICLE),tweet=node?.closest(TWEET);
        // Some timelines wrap an article and its action bar in the same tweet element.
        if(article&&tweet&&tweet.contains(article)&&!tweet.matches(ARTICLE))return tweet;
        return article||tweet||node?.closest(CELL)||null;
    }
    function isPostRoot(a) {
        if(!a?.matches(POST)||postRoot(a)!==a||a.closest(QUOTE+', #xi-hud'))return false;
        const structure=ARTICLE+', '+TWEET;
        if(!a.matches(structure)&&a.querySelector(structure))return false;
        return !a.parentElement?.closest(structure);
    }
    function ownsPostNode(a,node) {
        if(!a||postRoot(node)!==a)return false;
        const quote=node.closest(QUOTE);
        if(quote&&quote!==a&&a.contains(quote))return false;
        const nestedTweet=node.closest(TWEET);
        if(a.matches(TWEET)&&nestedTweet&&nestedTweet!==a&&a.contains(nestedTweet))return false;
        // X can mark a quoted card as one clickable block without marking it as an article.
        for(let link=node.closest('[role="link"]:not(a)');link&&link!==a&&a.contains(link);link=link.parentElement?.closest('[role="link"]:not(a)')){
            if(link.matches(TWEET))continue;
            if(link.querySelector('[data-testid="User-Name"], [data-testid="tweetText"], time'))return false;
        }
        return true;
    }
    function ownAll(a,selector) {return a?$$(selector,a).filter(n=>ownsPostNode(a,n)):[];}
    function ownOne(a,selector) {return a?$$(selector,a).find(n=>ownsPostNode(a,n))||null:null;}
    function statusId(link){
        try{const href=link?.getAttribute('href');if(!href)return '';const u=new URL(href,location.href);return /^https?:$/.test(u.protocol)&&/^(?:[a-z0-9-]+\.)*(?:x\.com|twitter\.com)$/i.test(u.hostname)?u.pathname.match(/^\/(?:[a-z0-9_]+|i\/web)\/status\/(\d+)(?:\/|$)/i)?.[1]||'':'';}catch{return '';}
    }
    function ownStatusId(a){
        if(!a)return '';
        const ids=new Set();
        for(const attr of ['data-tweet-id','data-status-id']){
            const id=a.getAttribute(attr);
            if(/^\d+$/.test(id||''))ids.add(id);
        }
        const inBody='[data-testid="tweetText"], [data-testid="noteTweet"], [data-testid="longformRichTextComponent"], [data-testid="twitterArticleRichTextView"], [data-testid="card.wrapper"], [lang]:not(article):not([role="article"])';
        const inPostBody=n=>{const body=n.closest(inBody);return body&&body!==a&&a.contains(body);};
        for(const time of ownAll(a,'time')){
            if(inPostBody(time))continue;
            const id=statusId(time.closest('a[href]'));if(id)ids.add(id);
        }
        const links=ownAll(a,'a[href*="/status/"]');
        for(const link of links){
            if(inPostBody(link))continue;
            const id=statusId(link);if(!id)continue;
            const path=new URL(link.href,location.href).pathname;
            if(link.closest('[data-testid="User-Name"]')||link.matches('[data-testid="tweetTimestamp"]')||
                /\/(?:analytics|(?:photo|video)\/\d+)\/?$/.test(path))ids.add(id);
        }
        return ids.size===1?[...ids][0]:'';
    }
    function nodeKey(a) {
        if(!postIds.has(a))postIds.set(a,'node:'+nextId++);
        return postIds.get(a);
    }
    function keyFor(a) {
        const id=ownStatusId(a);
        return id?'post:'+id:nodeKey(a);
    }
    function imageList(a) {
        const nodes=ownAll(a,'[data-testid="tweetPhoto"] img, a[href*="/photo/"] img, img[src*="pbs.twimg.com/media/"]');
        return [...new Set(nodes.map(n=>n.currentSrc||n.src).filter(u=>u&&/^(?:https?:|blob:)/i.test(u)))];
    }
    function posterFor(v,anchor) {
        if(v?.poster)return v.poster;
        const img=anchor&&$('img[src*="video_thumb"],img[src*="tweet_video_thumb"],img[src*="amplify_video_thumb"]',anchor);
        if(img)return img.currentSrc||img.src;
        const nodes=anchor?[anchor,...$$('[style*="background-image"]',anchor)]:[];
        for(const n of nodes){const m=n.style.backgroundImage?.match(/url\(["']?(https?:[^"')]+)["']?\)/);if(m&&/video_thumb|amplify_video|ext_tw_video/i.test(m[1]))return m[1];}
        return '';
    }
    function makeEntry(a) {
        const videos=ownAll(a,'video'),players=ownAll(a,PLAYER);
        const v=videos[0]||null, player=v?.closest(PLAYER)||players[0]||null;
        const images=imageList(a);
        return {key:keyFor(a),article:a,anchor:a,video:v,player,images,poster:posterFor(v,player)||posterFor(v,a),kind:v||player?'video':images.length?'image':'text'};
    }
    function mediaPermalinkId(href) {
        if(!href)return '';
        try{
            const u=new URL(href,location.href);
            if(!/^https?:$/.test(u.protocol)||!/^(?:[a-z0-9-]+\.)*(?:x\.com|twitter\.com)$/i.test(u.hostname))return '';
            return u.pathname.match(/^\/(?:[a-z0-9_]{1,15}|i\/web)\/status\/(\d+)\/(?:video|photo)\/\d+\/?$/i)?.[1]||'';
        }catch{return '';}
    }
    function standaloneKey(video,player,feed) {
        const links=[video.closest('a[href]')];
        if(player.matches(PLAYER))links.push(...$$('a[href*="/status/"]',player));
        const ids=new Set(links.map(link=>mediaPermalinkId(link?.getAttribute('href'))).filter(Boolean));
        const dialog=video.closest('[role="dialog"]');
        const routeId=dialog&&dialog===feed?mediaPermalinkId(location.href):'';
        // The media page names the primary player only. Replies or a second player
        // must have their own permalink before they can be associated with a post.
        let id='';
        if(ids.size===1){
            const linked=[...ids][0];
            if(!routeId||linked===routeId)id=linked;
        }else if(!ids.size&&routeId){
            const players=$$('video',dialog).filter(v=>!postRoot(v)&&v.closest('[role="dialog"]')===dialog);
            if(players.length===1&&players[0]===video)id=routeId;
        }
        return id?'post:'+id:nodeKey(player);
    }
    function standaloneEntry(video,feed) {
        if(!video?.isConnected||postRoot(video))return null;
        const player=video.closest(PLAYER)||video.parentElement;
        if(!player)return null;
        const key=standaloneKey(video,player,feed);
        const article=key.startsWith('post:')?articleFor({key,anchor:player}):null;
        return {key,article,anchor:player,player,video,images:[],poster:posterFor(video,player),kind:'video',
            standalone:true,standaloneSource:source(video)};
    }
    function standaloneStillSelected(selected) {
        if(selected.feedRoute&&selected.feedRoute!==routeKey())return false;
        const player=selected.anchor;
        if(!player?.isConnected)return false;
        const video=selected.video||$('video',player);
        return !!video?.isConnected&&player.contains(video)&&!postRoot(video)&&
            standaloneKey(video,player,selected.feedScope||scope())===selected.key;
    }
    function currentStandaloneEntry(selected) {
        if(selected.feedRoute!==routeKey())return null;
        const video=selected.anchor?.isConnected?$('video',selected.anchor):null;
        const current=standaloneEntry(video,scope());
        if(current&&current.key===selected.key){
            if(selected.key.startsWith('node:')){
                if(selected.standaloneSource&&current.standaloneSource!==selected.standaloneSource)return null;
                if(current.video===selected.video&&!selected.standaloneSource)selected.standaloneSource=current.standaloneSource;
            }
            return current;
        }
        if(current&&selected.key.startsWith('node:')&&current.video===selected.video&&current.anchor===selected.anchor&&
            selected.standaloneSource&&current.standaloneSource===selected.standaloneSource)return current;
        if(!selected.key.startsWith('post:'))return null;
        return entries().find(item=>item.standalone&&item.key===selected.key)||null;
    }
    function entries(videosOnly=false) {
        const p=scope(), items=[], seen=new Set(), videos=$$('video',p);
        // Ordinary autoplay only needs posts with a mounted video. Keep the same
        // ownership and media-dialog rules used by the full reading queue.
        const roots=videosOnly?new Set():$$(POST,p);
        if(videosOnly)for(const video of videos){
            const root=postRoot(video);
            if(root&&root!==p&&(p===document||p.contains(root))&&ownsPostNode(root,video))roots.add(root);
        }
        for(const a of roots){
            if(!isPostRoot(a))continue;
            if(!ownOne(a,'[data-testid="User-Name"], [data-testid="tweetText"], [data-testid="noteTweet"], [data-testid="twitterArticleRichTextView"], [data-testid="longformRichTextComponent"], div[lang], span[lang], p[lang], time, video, '+PLAYER+', [data-testid="tweetPhoto"], [data-testid="like"], [data-testid="unlike"]'))continue;
            const r=box(a);if(r.width<50||r.height<20)continue;
            const e=makeEntry(a);if(seen.has(e.key))continue;seen.add(e.key);items.push(e);
        }
        for(const video of videos){
            const item=standaloneEntry(video,p);
            if(!item||box(item.anchor).width<50)continue;
            if(!seen.has(item.key)){seen.add(item.key);items.push(item);continue;}
            const index=items.findIndex(e=>e.key===item.key);
            // The dialog may put its own text and controls in an article beside the player.
            if(index>=0&&!items[index].standalone&&(p.matches?.('[role="dialog"]')||!items[index].video))items[index]=item;
        }
        return items.sort((a,b)=>a.anchor===b.anchor?0:a.anchor.compareDocumentPosition(b.anchor)&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
    }
    function bestEntry() {
        const list=entries().filter(e=>visibleArea(e.anchor)>0);
        return list.sort((a,b)=>visibleArea(b.anchor)-visibleArea(a.anchor)||Math.abs(box(a.anchor).top+box(a.anchor).height/2-innerHeight/2)-Math.abs(box(b.anchor).top+box(b.anchor).height/2-innerHeight/2))[0]||null;
    }
    function bestVideoEntry(){
        let best=null,largestArea=0;
        for(const entry of entries(true)){
            if(!entry.video)continue;
            const area=visibleArea(entry.player||entry.anchor);
            if(area>largestArea){largestArea=area;best=entry;}
        }
        return best;
    }
    function currentVideo() {return stage ? stage.video : bestVideoEntry()?.video||null;}

    function source(v) { return v.currentSrc || v.src || v.srcObject || null; }
    function state(v) {
        const src=source(v); if(!src)return null;
        let p=playback.get(v);
        if(!p||p.src!==src) {
            p={src,attempted:false,manual:false,interactionAt:-Infinity,audioTouched:false,
                retryUntil:0,nextRetry:0,retries:0,pending:false,warned:false};
            playback.set(v,p);
        }
        return p;
    }
    function mark(v) { const p=state(v); if(p)p.attempted=true; }
    function stopRecovery(v,manual=true) {
        const p=state(v); if(!p)return;
        p.attempted=true;p.manual=manual;p.retryUntil=0;
    }
    function restoreAudio(v,p) {
        if(p.audioTouched)return;
        v.muted=false;
        if(v.volume===0)v.volume=0.5;
    }
    function safePlay(v, report = false) {
        if (v.ended) { try { v.currentTime=0; } catch {} }
        try { v.play()?.catch(()=>{if(report) notify('播放被浏览器或播放器阻止，请点击播放');}); }
        catch { if(report) notify('无法播放此视频'); }
    }
    function tryStart(v,p,report=false) {
        if(p.pending||v.ended||!v.paused)return;
        p.nextRetry=performance.now()+RETRY_DELAY;
        p.pending=true;
        try {
            Promise.resolve(v.play()).catch(()=>{
                if(report&&!settings.autoplay)notify('播放被阻止，请再点击播放');
            }).finally(()=>{p.pending=false;});
        }catch {p.pending=false;}
    }
    function startSession(v,p,explicit=false) {
        const first=!p.attempted;
        p.attempted=true;p.manual=false;p.warned=false;p.retries=0;
        if(explicit)p.interactionAt=-Infinity;
        p.retryUntil=performance.now()+RETRY_WINDOW;p.nextRetry=0;
        if(first)restoreAudio(v,p);
        if(v.ended&&explicit) {try{v.currentTime=0;}catch{}}
        tryStart(v,p,explicit);
    }
    function recover(v,p) {
        if(!p.attempted||p.manual||!p.retryUntil||!v.paused||v.ended||v.error||p.pending)return;
        const now=performance.now();
        if(now>p.retryUntil||p.retries>=MAX_RETRIES) {
            if(stage?.video===v&&p.retries>0&&!p.warned){p.warned=true;notify('播放器反复暂停，已停止自动重试；可按空格播放');}
            p.retryUntil=0;return;
        }
        if(now<p.nextRetry||now-p.interactionAt<1100||v.readyState<1)return;
        p.retries++;tryStart(v,p);
    }
    function initialPlayback(v, explicit=false, entering=false) {
        if(!v||v.error)return;
        const p=state(v);if(!p||(!explicit&&v.readyState<1))return;
        if(explicit){startSession(v,p,true);return;}
        if(p.manual)return;
        if(!p.attempted||(entering&&v.paused&&!v.ended))startSession(v,p);
        else recover(v,p);
    }
    // Native X controls in normal mode: recognize a user's action before a pause.
    // Media pause events alone cannot distinguish page code from a human action.
    function noteNativeInteraction(e) {
        if(stage||busy||!e.isTrusted)return;
        const t=e.target;if(!(t instanceof Element))return;
        const host=t.closest(PLAYER);
        let v=t.matches('video')?t:host&&$('video',host);
        if(!v&&e.type==='keydown'&&[' ','k','mediaplaypause','mediapause'].includes(e.key.toLowerCase())&&!isTyping(e))v=bestVideoEntry()?.video;
        if(!v)return;
        const p=state(v);if(p){p.interactionAt=performance.now();p.audioTouched=true;}
    }
    window.addEventListener('pointerdown',noteNativeInteraction,true);
    window.addEventListener('click',noteNativeInteraction,true);
    window.addEventListener('keydown',noteNativeInteraction,true);
    document.addEventListener('pause',e=>{
        const v=e.target;if(!(v instanceof HTMLVideoElement))return;
        const p=state(v);if(!p)return;
        if(performance.now()-p.interactionAt<1100)stopRecovery(v);
    },true);
    document.addEventListener('play',e=>{
        const v=e.target;if(!(v instanceof HTMLVideoElement))return;
        const p=state(v);if(!p)return;
        if(performance.now()-p.interactionAt<1100&&p.manual){p.manual=false;p.retryUntil=0;}
    },true);
    function scan() {
        if (busy || stage || document.hidden || !settings.autoplay || document.fullscreenElement) return;
        const e=bestVideoEntry(); if(!e?.video) return;
        const anchor=e.player||e.anchor;const r=box(anchor);
        if (visibleArea(anchor) < Math.min(r.width*r.height, innerWidth*innerHeight)*0.5) return;
        initialPlayback(e.video);
    }
    function togglePlay() {
        const v=currentVideo(); if(!v) {if(stage?.kind==='video'){if(stage.prefetchProbe?.player?.playing&&!stage.manualPause){stage.manualPause=true;stage.playRequested=false;return notify('已暂停，等待原视频恢复');}stage.manualPause=false;stage.playRequested=true;syncStage();return notify('视频仍在加载');}return notify('当前帖子没有视频');}
        const p=state(v);
        if(v.paused||v.ended) {
            if(stage){stage.manualPause=false;stage.playRequested=true;stage.advanceAttempted=false;}
            if(p){p.interactionAt=-Infinity;p.audioTouched=true;startSession(v,p,true);if(!settings.autoplay)p.retryUntil=0;}
            else safePlay(v,true);
        } else {if(stage){stage.manualPause=true;stage.playRequested=false;}stopRecovery(v);v.pause();}
        updateHud();
    }
    function changeTime(delta) {
        const v=currentVideo(); if(!v) {if(stage?.kind==='image')changeImage(delta>0?1:-1);return;}
        if(!Number.isFinite(v.duration)) return notify('此视频暂不支持定位');
        cancelSeekDrag();
        if(stage)prepareSeek(stage);
        try { v.currentTime=clamp(v.currentTime+delta,0,v.duration); updateHud(); } catch {}
    }
    function toggleMute() {
        const v=currentVideo(); if(!v) return;
        mark(v); const p=state(v);if(p)p.audioTouched=true; v.muted=!v.muted; if(!v.muted && v.volume===0) v.volume=0.5;
        updateHud(); notify(v.muted?'已静音':'已取消静音');
    }
    function changeVolume(delta) {
        const v=currentVideo(); if(!v) return;
        mark(v); const p=state(v);if(p)p.audioTouched=true; v.volume=clamp(Math.round((v.volume+delta)*100)/100,0,1); v.muted=v.volume===0;
        updateHud(); notify(`音量 ${Math.round(v.volume*100)}%`);
    }
    function changeRate(delta) {
        const v=currentVideo(); if(!v) return;
        try {v.playbackRate=clamp(Math.round((v.playbackRate+delta)*100)/100,0.25,3);updateHud();notify(`${v.playbackRate}×`);}catch{}
    }
    function time(n) {
        if(!Number.isFinite(n)) return '--:--';
        n=Math.max(0,Math.floor(n)); const h=Math.floor(n/3600), m=Math.floor(n/60)%60, s=n%60;
        return `${h?h+':':''}${h?String(m).padStart(2,'0'):m}:${String(s).padStart(2,'0')}`;
    }
    function toggleCaption() {
        settings.captionMode=MODES[(MODES.indexOf(settings.captionMode)+1)%MODES.length];
        GM_setValue('captionMode',settings.captionMode);applySettings();updateCaption(true);updatePreviews(true);notify(MODE_NAMES[settings.captionMode]);
    }
    function togglePreviews(){
        if(settings.captionMode==='hidden')return notify('纯媒体模式不显示预览；按 C 切换布局');
        const floating=settings.captionMode==='overlay';
        const key=floating?'overlayPreviews':'previews';
        settings[key]=!settings[key];GM_setValue(key,settings[key]);applySettings();
        if(stage){stage.prefetchAt=0;stage.prefetchStalls=0;}
        updatePreviews(true);notify(settings[key]?(floating?'紧凑透明预览已开启':'侧栏预览已开启'):'播放队列已关闭');
    }
    function togglePreload(){settings.preload=!settings.preload;GM_setValue('preload',settings.preload);if(stage){if(!settings.preload&&stage.prefetchProbe)finishProbe('自动补充已关闭',true);stage.prefetchAt=0;stage.prefetchStalls=0;stage.prefetchStatus='';updatePreviews(true);}notify(settings.preload?'后续帖子自动预加载已开启':'后续帖子自动预加载已关闭');}
    // A cached node or a link inside a quoted post is not proof of identity.
    function articleFor(e) {
        if(!e||(e.standalone&&!standaloneStillSelected(e)))return null;
        const expected=e.key?.startsWith('post:')?e.key.slice(5):'';
        if(!expected&&e.provisionalPost&&!sameProvisionalPost(e,e.article))return null;
        const matches=a=>!!a?.isConnected&&isPostRoot(a)&&(expected?ownStatusId(a)===expected:keyFor(a)===e.key);
        for(const a of [e.article,postRoot(e.video),postRoot(e.anchor)])if(matches(a))return a;
        if(!expected)return null;
        const feed=scope();
        for(const a of $$(POST,feed))if(matches(a))return a;
        if(feed!==document)for(const a of $$(POST))if(matches(a))return a;
        return null;
    }
    // Give the current post priority over speculative queue loading. Use the saved
    // scroll position, but never interact with a different post if restoration fails.
    function holdCurrent(selected,ms=5000){
        if(stage!==selected)return;
        if(selected.prefetchProbe)finishProbe('优先恢复当前原帖',true);
        selected.actionHoldUntil=Math.max(selected.actionHoldUntil||0,performance.now()+ms);
    }
    function rememberCurrentPosition(selected){
        const a=articleFor(selected);if(!a||selected.prefetchProbe||busy||selected.restoreInProgress)return;
        const sc=timelineScroll(a);selected.homePosition={sc,y:feedY(sc),offset:feedPosition(a,sc)-feedY(sc)};
    }
    async function restoreCurrent(selected,find,timeout=4500){
        if(stage!==selected||selected.feedRoute!==routeKey())return null;
        holdCurrent(selected,timeout+1800);selected.restoreInProgress=true;
        const until=performance.now()+timeout;
        try{
            let tried=0;
            do{
                if(stage!==selected||selected.feedRoute!==routeKey()||busy)return null;
                const a=articleFor(selected),result=a&&find(a);
                if(result)return result;
                const home=selected.homePosition;
                if(home&&home.sc.el.isConnected&&tried++<3){
                    const sc=scrollGeometry(home.sc.el,home.sc.doc);
                    const y=a?feedPosition(a,sc)-home.offset:home.y;
                    feedTo(sc,y);
                }
                await wait(250);
            }while(performance.now()<until);
            return null;
        }finally{selected.restoreInProgress=false;if(stage===selected)holdCurrent(selected,1800);}
    }

    const TRANSLATION_LABEL = /翻译自|譯自|显示原文|顯示原文|查看原文|显示译文|顯示譯文|查看译文|显示翻译|顯示翻譯|翻译帖子|翻譯貼文|翻译推文|翻譯推文|translated from|show original|view original|translate (?:post|tweet)|see translation|show translation|view translation/i;
    const readable = el => (el?.innerText || el?.textContent || '').trim();
    const SHOW_MORE = '[data-testid="tweet-text-show-more-link"]';
    const MORE_LABEL = /^(?:show more|read more|显示更多|顯示更多|展开全文|展開全文|查看全文)(?:\s*(?:…|\.{3}))?$/i;
    const TRANSLATION_ONLY = /^(?:translate (?:post|tweet)|(?:show|see|view) (?:translation|original)|translated from .{1,45}|(?:翻译自|譯自).{1,20}|(?:翻译|翻譯)(?:帖子|貼文|推文)|(?:显示|顯示|查看)(?:原文|译文|譯文|翻译|翻譯))$/i;
    const OTHER_POST_UI = '[data-testid="User-Name"],[data-testid*="Avatar"],[data-testid="socialContext"],[data-testid="card.wrapper"],[data-testid="quoteTweet"],[role="group"],[role="button"],button,nav,header,footer';
    function postBody(article) {
        const hasContent = el => !!el.textContent.trim() || !!$('img[alt]:not([alt=""])',el);
        const candidates = ownAll(article,'[data-testid="tweetText"],[data-testid="noteTweet"],[data-testid="longformRichTextComponent"],[data-testid="twitterArticleRichTextView"]');
        const outsideControls = (el,selector=OTHER_POST_UI) => {
            const container = el.closest(selector);
            return !container || container===article || !article.contains(container);
        };
        const populated=candidates.filter(el=>outsideControls(el)&&hasContent(el));
        // An already expanded long-form block can coexist with its feed excerpt.
        const body=populated.find(el=>!el.matches('[data-testid="tweetText"]'))||populated[0];
        if(body)return body;
        // X also renders some post text as a language-tagged block without a test id.
        return ownAll(article,'div[lang],p[lang],span[lang]').find(el=>{
            if(!outsideControls(el,OTHER_POST_UI+',a[href],div[role="link"]:not([data-testid="tweet"])')
                || el.querySelector('time,video,article,[data-testid="tweet"],[role="link"],'+OTHER_POST_UI))return false;
            const label=el.textContent.trim();
            return hasContent(el)&&!MORE_LABEL.test(label)&&!TRANSLATION_ONLY.test(label);
        })||null;
    }
    function captionText(body,more=null) {
        if(!body)return '';
        const pieces=[];
        function visit(node){
            if(node===more)return;
            if(node.nodeType===Node.TEXT_NODE){pieces.push(node.nodeValue);return;}
            if(node.nodeType!==Node.ELEMENT_NODE)return;
            if(node.matches('script,style,'+SHOW_MORE))return;
            if(node.tagName==='IMG'){pieces.push(node.alt||'');return;}
            if(node.tagName==='BR'){pieces.push('\n');return;}
            const block=node.matches('div,p,li,blockquote')&&node!==body;
            if(block&&pieces.length&&!pieces.at(-1).endsWith('\n'))pieces.push('\n');
            node.childNodes.forEach(visit);
            if(block&&pieces.length&&!pieces.at(-1).endsWith('\n'))pieces.push('\n');
        }
        visit(body);
        return pieces.join('').trim();
    }
    function showMoreControl(article,body) {
        const exact=ownOne(article,SHOW_MORE);
        if(exact)return exact;
        if(!body)return null;
        return ownAll(article,'button,[role="button"],a[href]').find(control=>
            (body.contains(control)||control.parentElement===body.parentElement) &&
            MORE_LABEL.test(readable(control)))||null;
    }
    function translationParts(article, author, body) {
        // Match the real translation row, including its icon and control, rather than inventing a label.
        const list=ownAll(article,'div,span,button,a,[role="button"]').filter(el=>{
            if(el===author||author?.contains(el)||el.contains(author)||el===body||body?.contains(el)||el.contains(body))return false;
            if($('video,article,[data-testid="tweet"]',el))return false;
            const t=readable(el);return t.length>0&&t.length<=190&&TRANSLATION_LABEL.test(t);
        });
        // Keep the outermost compact matching row(s), so a label and its button stay together.
        return list.filter(el=>!list.some(other=>other!==el&&other.contains(el))).slice(0,3);
    }
    function readCaption(e) {
        const a=articleFor(e);
        const id=e.key?.match(/^post:(\d+)$/)?.[1];
        let href=id?new URL('/i/web/status/'+id,location.origin).href:'';
        if(!a)return {author:null,body:null,text:'',more:null,translation:[],avatar:'',href,extraTime:'',key:'empty'};
        const own=selector=>ownOne(a,selector);
        const author=own('[data-testid="User-Name"]');
        const body=postBody(a),more=showMoreControl(a,body),text=captionText(body,more);
        const avatarHost=own('[data-testid="Tweet-User-Avatar"], [data-testid="UserAvatar-Container"], [data-testid^="UserAvatar-Container-"]');
        const img=(avatarHost&&$('img',avatarHost))||own('img[src*="profile_images"],img[src*="default_profile_images"]');
        const avatar=img?.currentSrc||img?.src||'';
        const tm=own('time');
        const link=tm?.closest('a[href]');
        if(id&&statusId(link)===id)href=link.href;
        const translation=translationParts(a,author,body);
        const extraTime=tm&&!author?.contains(tm)?readable(tm):'';
        const key=JSON.stringify([readable(author),author?$$('svg',author).map(n=>[n.getAttribute('data-testid'),n.getAttribute('aria-label'),n.innerHTML]):[],avatar,text,more?.getAttribute('href'),translation.map(readable),href,extraTime]);
        return {author,body,text,more,translation,avatar,href,extraTime,key};
    }
    function clonePostPart(source,kind,omit=null) {
        if(!source)return null;
        const clone=source.cloneNode(true);
        const original=[source,...$$('*',source)], copies=[clone,...$$('*',clone)];
        original.forEach((o,i)=>{
            const n=copies[i];if(!n)return;
            if(o===omit||n.matches('script,style,iframe,object,embed,video,audio,form,input,textarea')){n.remove();return;}
            if(kind==='body'){n.removeAttribute('class');n.removeAttribute('style');}
            if(n.matches('svg')&&/verif|认证|認證/i.test((o.getAttribute('data-testid')||'')+' '+(o.getAttribute('aria-label')||''))) n.setAttribute('data-xi-verified','');
            for(const attr of [...n.attributes])if(/^on/i.test(attr.name)||['id','data-testid','autofocus','contenteditable'].includes(attr.name))n.removeAttribute(attr.name);
            if(n.matches('img')&&o.currentSrc)n.src=o.currentSrc;
            if(n.matches('img')&&['body','translation','author'].includes(kind)){n.removeAttribute('width');n.removeAttribute('height');n.style.setProperty('width','1.15em','important');n.style.setProperty('height','1.15em','important');}
            // Translation actions relay to the live control in the original X post.
            const control=o.matches('a,button,[role="button"],[tabindex="0"]');
            const isTranslation=kind==='translation'&&control&&TRANSLATION_LABEL.test(readable(o));
            if(isTranslation){
                n.setAttribute('data-xi-translate-control','');n.style.cursor='pointer';const selected=stage,label=readable(o);
                n.addEventListener('click',async ev=>{ev.preventDefault();ev.stopPropagation();if(!selected||stage!==selected||selected.actionBusy)return;
                    selected.actionBusy=true;try{const live=await restoreCurrent(selected,a=>ownAll(a,'a,button,[role="button"],[tabindex="0"]').find(b=>readable(b)===label));if(!live||stage!==selected)return notify('原帖翻译按钮暂未恢复');live.click();setTimeout(()=>{if(stage===selected)updateCaption(true);},400);}finally{selected.actionBusy=false;}});
            }else if(n.matches('a[href]')){
                try {const url=new URL(o.href||o.getAttribute('href'),location.href);if(!/^https?:$/.test(url.protocol))n.removeAttribute('href');else {n.href=url.href;n.target='_blank';n.rel='noopener noreferrer';}}catch{n.removeAttribute('href');}
            }
        });
        if(kind==='author')clone.classList.add('xi-author-native');
        return clone;
    }
    function fullTextAction(selected,more){
        const nativeLink=more.closest('a[href]');
        if(nativeLink){
            const id=statusId(nativeLink);
            if(!id||selected.key!=='post:'+id)return null;
            const link=document.createElement('a');
            link.href=nativeLink.href;link.target='_blank';link.rel='noopener noreferrer';
            link.textContent='在原帖查看全文 ↗';return link;
        }
        const button=document.createElement('button');
        button.type='button';button.textContent='显示更多';
        button.addEventListener('click',async event=>{
            event.stopPropagation();
            if(stage!==selected||selected.actionBusy||busy)return;
            selected.actionBusy=true;
            try{
                const find=a=>showMoreControl(a,postBody(a));
                const live=await restoreCurrent(selected,find),a=articleFor(selected);
                if(!live||stage!==selected||!a||find(a)!==live)return notify('原帖的展开按钮暂不可用');
                if(live.closest('a[href]')){updateCaption(true);return;}
                live.click();
                if(stage===selected)updateCaption(true);
            }finally{selected.actionBusy=false;}
        });
        return button;
    }
    function updateCaption(force=false) {
        const panel=$('.xi-caption',hud);
        panel.hidden=!stage||settings.captionMode==='hidden';
        if(!stage)return;
        panel.dataset.mode=settings.captionMode;panel.dataset.kind=stage.kind;
        $('[data-cmd="caption"]',hud).textContent=MODE_NAMES[settings.captionMode];
        const now=performance.now();if(!force&&now-(stage.captionAt||0)<500)return;
        stage.captionAt=now;
        const first=stage.captionKey===undefined,c=readCaption(stage),parts=[c.author,c.body,c.more,...c.translation];
        // A temporarily recycled or partially mounted tweet must not erase the last good caption.
        // Never carry a previous tweet's text into a newly selected tweet.
        const hasBody=!!c.text;
        if(first){stage.captionWaitUntil=now+2500;stage.captionBodyReady=false;stage.captionAuthorReady=false;}
        if(!first&&!articleFor(stage))return;
        if(!force&&stage.captionKey===c.key&&parts.length===stage.captionParts?.length&&parts.every((n,i)=>n===stage.captionParts[i]))return;
        stage.captionKey=c.key;stage.captionParts=parts;
        const avatar=$('.xi-avatar',panel),author=$('.xi-author',panel),translated=$('.xi-translation',panel),body=$('.xi-caption-text',panel),main=$('.xi-text-post',hud),l=$('.xi-postlink',panel);
        if(first){avatar.hidden=true;avatar.removeAttribute('src');author.textContent='正在加载原帖信息…';translated.replaceChildren();body.textContent='正文加载中，或此帖仅包含媒体。';body.classList.add('xi-empty');main.textContent='正在加载正文…';l.hidden=true;l.removeAttribute('href');$('.xi-rail-scroll',panel).scrollTop=0;}
        if(c.avatar){avatar.hidden=false;if(avatar.getAttribute('src')!==c.avatar)avatar.src=c.avatar;}
        if(c.author&&readable(c.author)){author.replaceChildren(clonePostPart(c.author,'author'));if(c.extraTime){const tm=document.createElement('div');tm.className='xi-time-extra';tm.textContent=c.extraTime;author.append(tm);}stage.captionAuthorReady=true;}
        if(hasBody||c.translation.length)translated.replaceChildren(...c.translation.map(n=>clonePostPart(n,'translation')));
        if(hasBody){body.replaceChildren(clonePostPart(c.body,'body',c.more));body.classList.remove('xi-empty');stage.captionBodyReady=true;
            main.replaceChildren(clonePostPart(c.body,'body',c.more));
        }else if(!stage.captionBodyReady){const cached=stage.key.startsWith('post:')&&previewCache.get(stage.key)?.bodyText;
            body.textContent=cached||(stage.captionAuthorReady?'原帖当前没有可读取的正文。':'正在等候原帖正文…');body.classList.toggle('xi-empty',!cached);
            main.textContent=cached||'正文尚未加载…';
            if(cached)stage.captionBodyReady=true;
        }
        for(const host of [body,main]){
            host.querySelector('[data-xi-more]')?.remove();
            const action=c.more&&fullTextAction(stage,c.more);
            if(action){action.dataset.xiMore='';host.append(action);}
        }
        if(c.href){l.hidden=false;l.href=c.href;}
    }
    const LIKE_MARKER='[data-testid="unlike"],[data-testid="like"]';
    function likeState(control){
        if(!control)return null;
        const marker=control.closest(LIKE_MARKER)||$(LIKE_MARKER,control);
        if(marker)return marker.dataset.testid==='unlike';
        // X may prepend the localized count to the action, e.g. "12 Likes. Unlike".
        const label=(control.getAttribute('aria-label')||control.getAttribute('title')||'').replace(/[\u200e\u200f\u2066-\u2069]/g,'').trim();
        const action=label.split(/[.,，。:：!！\n]/).map(s=>s.trim()).filter(Boolean).at(-1)||'';
        if(/^(?:unlike(?: this (?:post|tweet))?|remove like|取消(?:点赞|點讚|按讚|喜欢|喜歡|讚|赞)|收回(?:讚|赞)|已(?:点赞|點讚|按讚|喜欢|喜歡))$/i.test(action))return true;
        if(/^(?:like(?: this (?:post|tweet))?|点赞|點讚|按讚|喜欢|喜歡|讚|赞)$/i.test(action))return control.getAttribute('aria-pressed')==='true';
        return null;
    }
    function nativeLike(article){
        if(!article)return null;
        const usable=el=>el.isConnected&&ownsPostNode(article,el)&&!el.matches(':disabled,[aria-disabled="true"]');
        for(const marker of ownAll(article,LIKE_MARKER)){
            const button=marker.closest('button,[role="button"]');
            const control=button&&article.contains(button)?button:($('button,[role="button"]',marker)||marker);
            if(usable(marker)&&usable(control)&&typeof control.click==='function')return control;
        }
        return ownAll(article,'button[aria-label],[role="button"][aria-label],button[title],[role="button"][title]')
            .find(control=>usable(control)&&likeState(control)!==null)||null;
    }
    function provisionalContent(article,video){
        return video||postBody(article)||ownOne(article,'video,[data-testid="tweetPhoto"] img,[data-testid="tweetText"],[data-testid="noteTweet"]');
    }
    function contentValue(node){
        return node?.matches('img,video')?source(node):captionText(node);
    }
    function captureProvisionalPost(entry){
        const article=entry.article;
        const witness=provisionalContent(article,entry.video);
        const control=nativeLike(article);
        const stamp=ownOne(article,'time[datetime]');
        const player=entry.player&&ownsPostNode(article,entry.player)?entry.player:null;
        return {article,witness,value:contentValue(witness),control,originalControl:control,player,
            author:authorHandle(article),stamp,time:stamp?.dateTime,buttonChanged:false,stale:false};
    }
    function sameProvisionalPost(selected,article){
        const pin=selected.provisionalPost;
        if(!pin||pin.stale)return false;
        const changed=!article?.isConnected||article!==pin.article||
            (pin.player&&!ownsPostNode(article,pin.player))||
            (pin.author&&authorHandle(article)!==pin.author)||
            (pin.stamp&&(!ownsPostNode(article,pin.stamp)||pin.stamp.dateTime!==pin.time));
        if(!changed){
            const control=nativeLike(article);
            if(pin.control&&control!==pin.control)pin.buttonChanged=true;
            if(!pin.control)pin.control=control;
            // Content and controls hydrate independently. A player, an unchanged
            // original button or an author + timestamp can anchor a late body.
            const hasAnchor=pin.player||(pin.originalControl&&!pin.buttonChanged)||(pin.author&&pin.time);
            if(pin.witness&&!ownsPostNode(article,pin.witness)){
                if(pin.value||!hasAnchor){pin.stale=true;selected.lastLike=null;return false;}
                pin.witness=null;
            }
            if(!pin.witness&&hasAnchor){
                pin.witness=provisionalContent(article,ownOne(article,'video'));
            }
            const value=contentValue(pin.witness);
            if(!pin.value||value===pin.value){
                if(value)pin.value=value;
                return true;
            }
        }
        pin.stale=true;selected.lastLike=null;
        return false;
    }
    function likeControl(selected=stage){
        if(!selected)return null;
        const article=articleFor(selected);
        if(selected.key.startsWith('post:'))return nativeLike(article);
        const pin=selected.provisionalPost;
        if(!article||!pin?.value||pin.buttonChanged||selected.prefetchProbe)return null;
        return pin.control;
    }
    function updateLike(){
        const n=likeControl();
        if(stage&&n){
            const count=readable(n);
            stage.lastLike={liked:likeState(n),count:/\p{N}/u.test(count)?count:''};
        }
        const info=stage?.lastLike;
        for(const b of $$('[data-cmd="like"]',hud)){
            b.disabled=!stage||!!stage.likePending;b.dataset.liked=String(!!info?.liked);
            if(info)b.setAttribute('aria-pressed',String(info.liked));else b.removeAttribute('aria-pressed');
            b.textContent=stage?.likePending?'处理中…':(info?.liked?'♥ 已赞':'♡ 点赞')+(info?.count?' '+info.count:'');
            b.title=n?'点赞 / 取消 (F)':'按 F 查找当前帖子的点赞按钮';
        }
    }
    async function toggleLike(){
        const selected=stage;if(!selected||selected.likePending)return;
        if(busy||selected.actionBusy)return notify('请等当前帖子操作完成后再点赞');
        if(!selected.key.startsWith('post:')&&!likeControl(selected))return notify('暂时无法确认这条帖子的点赞按钮，请打开原帖');
        selected.likePending=true;selected.actionBusy=true;holdCurrent(selected,7000);updateLike();
        try{
            if(!likeControl(selected)&&selected.key.startsWith('post:'))await restoreCurrent(selected,nativeLike);
            if(stage!==selected||selected.feedRoute!==routeKey())return;
            // Resolve again after restoration because X may have replaced the button.
            const n=likeControl(selected),wasLiked=likeState(n);
            if(wasLiked===null)return notify('这条帖子的点赞按钮尚未加载，可打开原帖');
            n.click(); // Exactly one native click per keypress; never auto-retry a toggle.
            for(let i=0;i<20;i++){
                await wait(150);if(stage!==selected||selected.feedRoute!==routeKey())return;
                if(likeState(likeControl(selected))===!wasLiked){updateLike();return notify(wasLiked?'已取消点赞':'已点赞');}
            }
            notify('已触发原帖按钮，但 X 尚未确认；请勿连续重复操作');
        }finally{selected.likePending=false;selected.actionBusy=false;if(stage===selected){holdCurrent(selected,2500);updateLike();updateCaption(true);}}
    }
    let followBusy=false;
    function authorHandle(article){
        const n=ownOne(article,'[data-testid="User-Name"]');
        if(!n)return '';
        // Prefer a profile URL rather than concatenated visible name/handle/time text.
        const handles=new Set();
        for(const a of $$('a[href]',n)){
            const p=(a.getAttribute('href')||'').match(/^(?:(?:https?:)?\/\/(?:[a-z0-9-]+\.)*(?:x\.com|twitter\.com))?\/([A-Za-z0-9_]{1,15})\/?$/i);
            if(p)handles.add(p[1].toLowerCase());
        }
        if(handles.size===1)return [...handles][0];
        const labels=$$('span,div,a',n).filter(el=>!el.children.length).map(el=>readable(el).match(/^@([A-Za-z0-9_]{1,15})$/)?.[1]?.toLowerCase()).filter(Boolean);
        const unique=[...new Set(labels)];
        return unique.length===1&&(!handles.size||handles.has(unique[0]))?unique[0]:'';
    }
    function followKind(n,handle){
        for(const raw of [n.getAttribute('aria-label'),readable(n)]){
            const text=(raw||'').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim();
            const m=text.match(/^(unfollow|following|follow|取消关注|取消關注|已关注|已關注|停止关注|停止關注|关注|關注)\s*@([A-Za-z0-9_]{1,15})\s*$/i);
            if(!m||m[2].toLowerCase()!==handle)continue;
            return /^(follow|关注|關注)$/i.test(m[1])?'follow':'following';
        }
        return '';
    }
    async function followAuthor(){
        if(!stage||followBusy||busy||stage.actionBusy)return;
        const selected=stage;selected.actionBusy=true;holdCurrent(selected,6500);
        let article;try{article=await restoreCurrent(selected,a=>authorHandle(a)?a:null);}finally{selected.actionBusy=false;}
        if(stage!==selected||selected.feedRoute!==routeKey())return;
        const handle=authorHandle(article);
        if(!article||!handle)return notify('未能识别当前原帖作者，未执行关注');
        const controls=ownAll(article,'button,[role="button"]');
        const direct=controls.find(n=>followKind(n,handle)==='following')||controls.find(n=>followKind(n,handle)==='follow');
        if(direct){if(followKind(direct,handle)==='following')return notify('@'+handle+' 已关注');direct.click();return notify('已提交关注 @'+handle+'，以 X 的结果为准');}
        const caret=ownOne(article,'[data-testid="caret"]');
        if(!caret)return notify('当前帖子未提供关注入口，可打开原帖关注');
        const shown=n=>n.isConnected&&box(n).width>0&&box(n).height>0&&getComputedStyle(n).visibility!=='hidden';
        const menuItems=()=>$$('[role="menuitem"]').filter(shown);
        if(menuItems().length)return notify('请先关闭其他 X 菜单，再按 Shift+F');
        followBusy=true;let opened=false,clicked=false;
        try{
            caret.click();opened=true;
            for(let i=0;i<12;i++){
                await wait(100);if(stage!==selected||!article.isConnected||authorHandle(article)!==handle)return;
                const items=menuItems();
                const followed=items.find(n=>followKind(n,handle)==='following');
                if(followed){notify('@'+handle+' 已关注');return;}
                const follow=items.find(n=>followKind(n,handle)==='follow');
                if(follow){follow.click();clicked=true;notify('已提交关注 @'+handle+'，以 X 的结果为准');return;}
            }
            notify('未找到 @'+handle+' 的关注按钮，未执行关注');
        }finally{followBusy=false;if(opened&&!clicked&&caret.isConnected&&menuItems().length)caret.click();}
    }
    function previewName(e){return readable(ownOne(e.article,'[data-testid="User-Name"]')).split('\n')[0]||'帖子';}
    // Metadata only: never retain detached video nodes or media blobs in the queue.
    function routeKey(){return location.pathname+location.search;}
    function resetTimeline(){previewCache.clear();timelineKeys=[];cacheRoute=routeKey();}
    function cacheEntries(list=entries()) {
        if(cacheRoute!==routeKey())resetTimeline();
        const live=new Map(list.map(e=>[e.key,e]));
        const sc=timelineScroll(list[0]?.anchor||stage?.anchor);
        for(const e of list){
            const priorKey=observedKeys.get(e.anchor);observedKeys.set(e.anchor,e.key);
            if(priorKey?.startsWith('node:')&&priorKey!==e.key&&previewCache.has(priorKey)){
                // X can reuse this DOM element for an entirely different post.
                // Preserve the queue position, then read the newly identified post afresh.
                previewCache.delete(priorKey);timelineKeys=timelineKeys.map(k=>k===priorKey?e.key:k).filter((k,i,a)=>a.indexOf(k)===i);
            }
            const old=previewCache.get(e.key)||{};
            const name=previewName(e),bodyText=captionText(postBody(e.article)),text=bodyText.slice(0,130);
            const kind=e.kind==='text'&&old.kind&&old.kind!=='text'?old.kind:e.kind;
            const thumb=e.poster||e.images[0]||old.thumb||'';
            previewCache.set(e.key,{key:e.key,kind,name:name==='帖子'&&old.name?old.name:name,text:text||old.text||'',
                bodyText:e.key.startsWith('post:')?(bodyText||old.bodyText||''):'',thumb:thumb.startsWith('blob:')?'':thumb,y:feedPosition(e.anchor,sc),scrollId:sc.id});
        }
        // Merge unseen runs using neighboring stable IDs. Unmounted posts keep their place.
        const keys=list.map(e=>e.key), known=new Set(timelineKeys);
        for(let i=0;i<keys.length;){
            if(known.has(keys[i])){i++;continue;}
            const begin=i;while(i<keys.length&&!known.has(keys[i]))i++;
            const run=keys.slice(begin,i),before=begin?keys[begin-1]:null,after=keys[i];
            const left=timelineKeys.indexOf(before),right=timelineKeys.indexOf(after);
            let at=right>=0&&(left<0||left<right)?right:left>=0?left+1:-1;
            if(at<0){const y=previewCache.get(run[0])?.y;at=timelineKeys.findIndex(k=>previewCache.get(k)?.y>y);if(at<0)at=timelineKeys.length;}
            timelineKeys.splice(at,0,...run);run.forEach(k=>known.add(k));
        }
        if(timelineKeys.length>CACHE_LIMIT){
            const center=Math.max(0,timelineKeys.indexOf(stage?.key));
            const start=clamp(center-Math.floor(CACHE_LIMIT/2),0,timelineKeys.length-CACHE_LIMIT);
            timelineKeys=timelineKeys.slice(start,start+CACHE_LIMIT);
            const keep=new Set(timelineKeys);for(const k of previewCache.keys())if(!keep.has(k))previewCache.delete(k);
        }
        return live;
    }
    function relativeKeys(key,dir){const i=timelineKeys.indexOf(key);return i<0?[]:dir>0?timelineKeys.slice(i+1):timelineKeys.slice(0,i).reverse();}
    function futureEntries(list=entries()) {
        if(!stage)return [];
        const live=cacheEntries(list);
        return relativeKeys(stage.key,1).map(k=>live.get(k)).filter(Boolean);
    }
    function previewQueue(live){
        const current=stage?.key;if(!current)return [];
        const previous=relativeKeys(current,-1),future=relativeKeys(current,1).slice(0,PREVIEW_LIMIT);
        const result=[];
        const add=(key,role,label)=>{const d=previewCache.get(key);if(d)result.push({...d,role,label,offline:!live.has(key)});};
        // Show the nearest earlier video even if the immediate previous post is text/image.
        const lastVideo=previous.find(k=>previewCache.get(k)?.kind==='video');
        if(lastVideo&&lastVideo!==previous[0])add(lastVideo,'previous','上一视频');
        if(previous[0])add(previous[0],'previous','上一帖 · W');
        add(current,'current','当前播放');
        future.forEach((k,i)=>add(k,'next',i===0?'下一帖 · S':`+${i+1}`));
        return result;
    }
    // 5.7: probe continuously along the LIVE tail until the desired queue fills.
    // X can recycle the selected article. Keep its key and playback snapshot, then restore scroll.
    const probeLog=[];
    function traceProbe(event,sc,extra={}){
        probeLog.push({event,fullscreen:document.fullscreenElement?.id||document.fullscreenElement?.tagName||'none',scroll:sc?Math.round(feedY(sc)):null,max:sc?Math.round(feedMax(sc)):null,container:sc?(sc.el===sc.doc?'document':sc.el.tagName+':'+sc.id):null,future:futureCount(),...extra});
        if(probeLog.length>30)probeLog.shift();
    }
    function diagnostics(){
        const sc=timelineScroll(),info={version:'5.9.2',fullscreen:document.fullscreenElement?.id||document.fullscreenElement?.tagName||'none',autoPreload:settings.preload,queueVisible:previewsVisible(),autoNext:settings.autoNext,livePosts:entries().length,following:futureCount(),scroll:feedY(sc),maxScroll:feedMax(sc),status:stage?.prefetchStatus||'未进入沉浸',originalMounted:!!articleFor(stage),captionLoaded:!!stage?.captionBodyReady,likeButtonFound:!!likeControl(),originalIdKnown:!!stage?.key?.startsWith('post:'),actionPending:!!stage?.actionBusy,trace:probeLog};
        console.log('[X Immersive diagnostics]',info);prompt('复制以下预加载诊断（不含账号、帖子正文或网址）：',JSON.stringify(info,null,2));
    }
    function futureCount(){return stage?relativeKeys(stage.key,1).length:0;}
    function snapshotPlayer(v){return v?{v,time:v.currentTime,rate:v.playbackRate,volume:v.volume,muted:v.muted,playing:!v.paused&&!v.ended}:null;}
    function restoreProbePlayback(){
        const saved=stage?.resumeAfterProbe,v=stage?.video;
        if(!saved||!v||v.readyState<1||performance.now()<(stage.resumeAt||0))return;
        stage.resumeAfterProbe=null;
        if(v!==saved.v||v.currentTime+1<saved.time){
            if(Number.isFinite(v.duration)&&v.duration>0)try{v.currentTime=clamp(saved.time,0,Math.max(0,v.duration-.15));}catch{}
            try{v.playbackRate=saved.rate;v.volume=saved.volume;v.muted=saved.muted;}catch{}
        }
        if(stage.manualPause||!saved.playing){if(stage.manualPause){stopRecovery(v);v.pause();}return;}
        if(v.paused&&!v.ended){const p=state(v);if(p){p.audioTouched=true;startSession(v,p,true);}else safePlay(v);}
    }
    function finishProbe(reason='',cancel=false){
        if(!stage?.prefetchProbe)return;
        const probe=stage.prefetchProbe;stage.prefetchProbe=null;
        const gained=Math.max(0,futureCount()-probe.count);
        traceProbe('finish',probe.sc,{gained,reason:reason||'queue filled'});
        if(stage.feedRoute===routeKey()){
            for(const {sc,y} of [...probe.origins.values()].reverse())if(sc.el.isConnected)feedTo(sc,y);
            const current=entries().find(e=>e.key===stage.key);
            if(current&&probe.anchorOffset!==null){const sc=timelineScroll(current.anchor);feedTo(sc,feedPosition(current.anchor,sc)-probe.anchorOffset);}
        }
        if(probe.player){stage.resumeAfterProbe=probe.player;stage.resumeAt=performance.now()+550;}
        stage.prefetchStalls=gained?0:Math.min(4,(stage.prefetchStalls||0)+1);
        stage.prefetchAt=performance.now()+(cancel?900:gained?1800:Math.min(24000,3500*Math.pow(2,stage.prefetchStalls-1)));
        stage.prefetchStatus=cancel?reason:gained?`新增 ${gained} 帖`:reason||'X 未返回新帖';stage.previewAt=0;
        stage.actionHoldUntil=Math.max(stage.actionHoldUntil||0,performance.now()+1800);
    }
    function startProbe(sc,list,manual=false){
        const origin=feedY(sc),anchor=stage.anchor;
        updateCaption(true);updateLike();rememberCurrentPosition(stage);
        stage.prefetchProbe={sc,origins:new Map([[sc.el,{sc,y:origin}]]),anchorOffset:anchor?.isConnected?feedPosition(anchor,sc)-origin:null,count:futureCount(),manual,player:snapshotPlayer(stage.video),due:0,deadline:performance.now()+(manual?22000:16000),steps:0,stalls:0,lastCount:futureCount(),lastMax:feedMax(sc),lastChange:performance.now(),nudge:false,travel:0};
        stage.prefetchStatus='正在补充…';stage.previewAt=0;traceProbe('start',sc,{manual});
    }
    function tickProbe(currentLive){
        const probe=stage?.prefetchProbe;if(!probe)return;
        if(busy||stage.actionBusy||followBusy||document.hidden||stage.feedRoute!==routeKey()||(!settings.preload&&!probe.manual)){finishProbe('已停止补充',true);return;}
        const now=performance.now();if(now<probe.due)return;
        const live=currentLive||cacheEntries(),count=futureCount();
        if(count>=PREVIEW_LIMIT){finishProbe();return;}
        if(now>=probe.deadline||probe.steps>=22){finishProbe('X 暂未补齐');return;}
        // Use a still-mounted downstream post to locate the actual timeline, even if the current post is gone.
        const future=relativeKeys(stage.key,1).map(k=>live.get(k)).filter(Boolean);
        const tail=future.at(-1)||live.get(stage.key)||[...live.values()].at(-1);
        let sc=probe.sc;
        if(tail){const next=timelineScroll(tail.anchor);if(next.el!==sc.el&&(!sc.el.isConnected||feedMax(next)>8)){sc=next;probe.sc=sc;}}
        if(!sc.el.isConnected){finishProbe('时间线已卸载');return;}
        sc=scrollGeometry(sc.el,sc.doc);probe.sc=sc;
        if(!probe.origins.has(sc.el))probe.origins.set(sc.el,{sc,y:feedY(sc)});
        const max=feedMax(sc),y=feedY(sc),height=Math.max(100,sc.height);
        if(count!==probe.lastCount||Math.abs(max-probe.lastMax)>12){probe.lastChange=now;probe.lastCount=count;probe.lastMax=max;probe.nudge=false;}
        // Follow the actual last mounted post, not a fixed distance from the original.
        const tailGoal=tail?.anchor?.isConnected?feedPosition(tail.anchor,sc)+box(tail.anchor).height-height*.75:y+height;
        let goal=Math.min(max,Math.max(y+height*1.2,tailGoal));
        // Limit individual movement so virtualized posts between batches can be observed.
        goal=Math.min(goal,y+height*1.5);
        if(max-y<=5){
            // At the bottom, allow the sentinel time to resolve; re-enter it once if needed.
            if(now-probe.lastChange>2100&&!probe.nudge&&y>35){feedTo(sc,y- Math.min(180,height*.25));probe.nudge=true;probe.due=now+500;traceProbe('bottom-nudge',sc);return;}
            if(now-probe.lastChange>4800){finishProbe('已到底，X 未返回新帖');return;}
            probe.due=now+500;stage.prefetchStatus='等待 X 加载…';return;
        }
        let moved=feedTo(sc,goal);
        if(moved<2){
            // A clipped wrapper may look scrollable but be the wrong element. Try other actual ancestors.
            for(const other of scrollOptions(tail?.anchor||stage.anchor)){
                if(other.el===sc.el||feedMax(other)-feedY(other)<8)continue;
                if(!probe.origins.has(other.el))probe.origins.set(other.el,{sc:other,y:feedY(other)});
                const delta=feedBy(other,Math.max(100,other.height)*1.15);
                if(delta>2){sc=other;probe.sc=other;moved=delta;break;}
            }
        }
        probe.steps++;probe.travel+=moved;traceProbe('step',sc,{moved:Math.round(moved),live:live.size});
        if(moved<2){if(++probe.stalls>=3){finishProbe('滚动未生效；可用 Shift+B 诊断');return;}}else probe.stalls=0;
        if(probe.travel>Math.max(100,innerHeight)*(probe.manual?32:25)){finishProbe('本轮探测达上限');return;}
        probe.due=now+500;stage.previewAt=0;stage.prefetchStatus='正在向下加载…';
    }
    function maybePrefetch(){
        if(!stage||seekDrag)return;
        if(stage.prefetchProbe){tickProbe();return;}
        if(busy||stage.actionBusy||followBusy||stage.restoreInProgress||document.hidden||!settings.preload||!(previewsVisible()||settings.autoNext)||stage.feedRoute!==routeKey())return;
        if(performance.now()<(stage.actionHoldUntil||0))return;
        // Do not start another speculative scroll while the original post is still recovering.
        if(!stage.key.startsWith('post:')||!articleFor(stage)){stage.prefetchStatus='等待原帖信息恢复';return;}
        if(!stage.captionBodyReady&&performance.now()<stage.captionWaitUntil){stage.prefetchStatus='等候原帖正文';return;}
        const now=performance.now();if(now<(stage.prefetchAt||0))return;
        const list=entries(),live=cacheEntries(list),count=futureCount();
        if(count>=PREVIEW_LIMIT){stage.prefetchStatus='队列已补齐';stage.prefetchStalls=0;stage.prefetchAt=now+2000;return live;}
        stage.prefetchCount=count;stage.prefetchAt=now+PRELOAD_COOLDOWN;
        // Do not insist on an attached current article: virtualized timelines may remove it while loading.
        const anchor=stage.anchor?.isConnected?stage.anchor:list.at(-1)?.anchor;
        const sc=timelineScroll(anchor);if(!list.length||sc.height<40){stage.prefetchStatus='等待时间线恢复';return;}
        startProbe(sc,list);tickProbe(live);
    }
    function manualPrefetch(){
        if(!stage||busy||stage.actionBusy||followBusy||seekDrag)return;
        if(stage.prefetchProbe)finishProbe('重新补充',true);
        const list=entries(),live=cacheEntries(list);stage.prefetchStalls=0;
        const sc=timelineScroll(stage.anchor?.isConnected?stage.anchor:list.at(-1)?.anchor);
        startProbe(sc,list,true);tickProbe(live);updatePreviews(true);notify('正在补充预览，完成后返回当前帖子');
    }
    function updatePreviews(force=false,currentLive){
        const rail=previewPanel, floating=settings.captionMode==='overlay';
        const parent=floating?hud:captionPanel;
        if(rail.parentElement!==parent)parent.append(rail);
        rail.classList.toggle('xi-floating',floating);
        rail.hidden=!stage||!previewsVisible();
        const b=$('[data-cmd="previews"]',hud);
        b.hidden=settings.captionMode==='hidden';
        b.textContent='预览：'+(previewsVisible()?(floating?'透明':'侧栏'):'关');
        b.setAttribute('aria-pressed',String(previewsVisible()));
        if(!stage)return;
        const now=performance.now();if(!force&&now-(stage.previewAt||0)<600)return;stage.previewAt=now;
        const live=currentLive||cacheEntries();if(rail.hidden)return;
        const data=previewQueue(live),next=data.filter(d=>d.role==='next');
        const loaded=next.filter(d=>!d.offline).length;
        const status=next.length>=PREVIEW_LIMIT?'队列已补齐':settings.preload?(stage.prefetchStatus||'自动补充中'):'手动加载';
        const count=floating?`${next.length}/${PREVIEW_LIMIT}${stage.prefetchProbe?' …':''}`:`后续 ${next.length}/${PREVIEW_LIMIT} · 页面内 ${loaded} · ${status}`;
        const label=$('.xi-preview-count',hud);if(label.textContent!==count)label.textContent=count;label.title=status;
        const wrap=$('.xi-preview-list',hud),selectedChanged=wrap.dataset.current!==stage.key;
        const layoutChanged=wrap.dataset.layout!==settings.captionMode;
        const oldCards=new Map([...wrap.querySelectorAll('button[data-preview-key]')].map(n=>[n.dataset.previewKey,n]));
        let cursor=wrap.firstElementChild;
        for(const d of data){
            let card=oldCards.get(d.key);oldCards.delete(d.key);
            if(!card){card=document.createElement('button');card.type='button';card.className='xi-preview-card';card.dataset.previewKey=d.key;
                const role=document.createElement('div');role.className='xi-preview-role';
                const thumb=document.createElement('span');thumb.className='xi-preview-thumb';
                const copy=document.createElement('span');copy.className='xi-preview-copy';copy.append(document.createElement('strong'),document.createElement('span'));card.append(role,thumb,copy);}
            if(card!==cursor)wrap.insertBefore(card,cursor);cursor=card.nextElementSibling;
            card.dataset.role=d.role;card.dataset.offline=String(d.offline);
            if(d.role==='current')card.setAttribute('aria-current','true');else card.removeAttribute('aria-current');
            card.title=[d.label,d.name,d.text,d.offline?'原帖暂未挂载，点击尝试恢复':''].filter(Boolean).join(' · ');
            const role=$('.xi-preview-role',card);const roleText=d.role==='current'&&d.kind!=='video'?'当前帖子':d.label;if(role.textContent!==roleText)role.textContent=roleText;
            const fallback=d.kind==='video'?'▶ 视频':d.kind==='image'?'图片':'文字';
            const thumbKey=d.thumb+'|'+fallback;
            if(card.dataset.thumb!==thumbKey||(card.dataset.thumbFailed&&performance.now()-Number(card.dataset.thumbFailed)>12000&&Number(card.dataset.thumbRetries||0)<2)){
                const same=card.dataset.thumb===thumbKey;card.dataset.thumbRetries=String(same?Number(card.dataset.thumbRetries||0)+1:0);delete card.dataset.thumbFailed;card.dataset.thumb=thumbKey;
                const old=$('.xi-preview-thumb',card),thumb=document.createElement(d.thumb?'img':'span');thumb.className='xi-preview-thumb';
                if(d.thumb){thumb.alt='';thumb.decoding='async';thumb.loading='eager';thumb.fetchPriority='low';thumb.addEventListener('error',()=>{if(!thumb.isConnected)return;card.dataset.thumbFailed=String(performance.now());const n=document.createElement('span');n.className='xi-preview-thumb';n.textContent=fallback;thumb.replaceWith(n);},{once:true});thumb.src=d.thumb;}
                else thumb.textContent=fallback;old.replaceWith(thumb);}
            const name=$('strong',card),copy=$('.xi-preview-copy span',card),body=d.text||({video:'视频帖子',image:'图片帖子',text:'文字帖子'}[d.kind]);
            if(name.textContent!==d.name)name.textContent=d.name;if(copy.textContent!==body)copy.textContent=body;
        }
        for(const card of oldCards.values())card.remove();
        let empty=$('.xi-preview-empty',wrap);
        if(next.length<PREVIEW_LIMIT){if(!empty){empty=document.createElement('div');empty.className='xi-preview-empty';wrap.append(empty);}const msg=next.length?status:'等待新帖 · Shift+S 补充';if(empty.textContent!==msg)empty.textContent=msg;}
        else empty?.remove();
        // Reset only on navigation/layout change, not on background loading or thumbnail updates.
        if(selectedChanged||layoutChanged){wrap.scrollTop=0;wrap.scrollLeft=0;wrap.dataset.current=stage.key;wrap.dataset.layout=settings.captionMode;}
    }
    function showStatus(text=''){const n=$('.xi-status',hud);n.hidden=!text;n.textContent=text;}
    function renderMedia(){if(!stage)return;const {video:v,kind,images,imageIndex}=stage;
        const panel=$('.xi-media',hud),img=$('.xi-media-image',hud),text=$('.xi-text-post',hud),nav=$('.xi-image-nav',hud);
        panel.dataset.kind=kind;panel.hidden=!!v&&popOpen(v);img.hidden=true;text.hidden=true;nav.hidden=true;
        if(kind==='image'&&images.length){panel.hidden=false;const url=images[clamp(imageIndex,0,images.length-1)];if(img.getAttribute('src')!==url)img.src=url;img.hidden=false;nav.hidden=images.length<2;$('.xi-image-count',hud).textContent=`${imageIndex+1} / ${images.length}`;}
        else if(kind==='text'){panel.hidden=false;text.hidden=false;}
        else if(panel.hidden===false&&stage.poster){if(img.getAttribute('src')!==stage.poster)img.src=stage.poster;img.hidden=false;}
        if(busy)showStatus('正在寻找后续帖子…');
        else if(!stage.anchor?.isConnected&&!v)showStatus('原帖暂未加载，仍可切换帖子或退出');
        else if(kind==='video'&&(!v||v.readyState<2)){showStatus(v?.error?'视频加载失败，按空格重试或 S 切换':'正在等待视频加载…（W/S 切换，Esc 退出）');}
        else showStatus();
    }
    function changeImage(dir){if(!stage||stage.kind!=='image'||!stage.images.length)return;stage.imageIndex=(stage.imageIndex+dir+stage.images.length)%stage.images.length;renderMedia();}
    function updateHud(currentLive) {
        if(!stage)return;
        const v=stage.video;
        $('[data-cmd="play"]',hud).textContent=!v?'▶ 播放':v.paused||v.ended?'▶ 播放':'Ⅱ 暂停';
        $('[data-cmd="play"]',hud).disabled=stage.kind!=='video';
        $('[data-cmd="mute"]',hud).textContent=!v?'声音':v.muted||v.volume===0?'静音':'音量 '+Math.round(v.volume*100)+'%';
        for(const name of ['mute','slower','faster'])$(`[data-cmd="${name}"]`,hud).disabled=!v;
        $('.xi-rate',hud).textContent=v?v.playbackRate+'×':'—';
        $('[data-cmd="fit"]',hud).textContent=FIT_NAMES[settings.fit];
        $('[data-cmd="full"]',hud).textContent=document.fullscreenElement?'退出全屏':'全屏';
        updateSeekBar();
        for(const b of $$('.xi-bottom [data-cmd="back"],.xi-bottom [data-cmd="forward"]',hud)){b.disabled=!v&&stage.kind!=='image';b.textContent=stage.kind==='image'?(b.dataset.cmd==='back'?'上一张':'下一张'):(b.dataset.cmd==='back'?'−5s':'+5s');}
        updateAutoNextButton();updateCaption();updateLike();updatePreviews(false,currentLive);renderMedia();
    }
    const seekTime=$('.xi-time',hud);
    function updateSeekBar(){
        if(!stage)return;
        const video=stage.video;
        const finite=!!video&&Number.isFinite(video.duration)&&video.duration>0;
        seek.disabled=!finite;
        const preview=finite&&seekDrag?.video===video;
        const current=preview?seekDrag.fraction*video.duration:video?.currentTime;
        seek.value=finite?String(Math.round(current/video.duration*1000)):'0';
        seekTime.textContent=video?`${time(current)} / ${time(video.duration)}`:stage.kind==='image'?`${stage.imageIndex+1} / ${stage.images.length} 张图片`:stage.kind==='text'?'文字帖子':'视频加载中';
    }
    function prepareSeek(selected){
        holdCurrent(selected,1800);
        // A prefetch snapshot can otherwise overwrite a deliberate backward seek.
        selected.resumeAfterProbe=null;
    }
    function commitSeek(video,fraction){
        if(busy||!video?.isConnected||stage?.video!==video||!Number.isFinite(video.duration)||video.duration<=0)return false;
        prepareSeek(stage);
        try{video.currentTime=clamp(fraction,0,1)*video.duration;}catch{notify('此视频暂不支持定位');updateSeekBar();return false;}
        updateSeekBar();
        return true;
    }
    function cancelSeekDrag(){
        const drag=seekDrag;
        if(!drag)return;
        seekDrag=null;
        try{if(seek.hasPointerCapture(drag.pointerId))seek.releasePointerCapture(drag.pointerId);}catch{}
        updateSeekBar();
    }
    function updateDragPosition(event){
        const rect=seek.getBoundingClientRect();
        if(rect.width>0)seekDrag.fraction=clamp((event.clientX-rect.left)/rect.width,0,1);
        updateSeekBar();
    }
    seek.addEventListener('pointerdown',event=>{
        if(event.button!==0||event.isPrimary===false||seekDrag||seek.disabled||!stage?.video||busy)return;
        event.preventDefault();
        const video=stage.video;
        prepareSeek(stage);
        seekDrag={pointerId:event.pointerId,selected:stage,video,src:source(video),wasPlaying:!video.paused&&!video.ended,fraction:video.currentTime/video.duration};
        try{seek.setPointerCapture(event.pointerId);}catch{} // Window listeners also handle a release outside the bar.
        updateDragPosition(event);
    });
    window.addEventListener('pointermove',event=>{
        if(!seekDrag||event.pointerId!==seekDrag.pointerId)return;
        event.preventDefault();
        updateDragPosition(event);
    },true);
    window.addEventListener('pointerup',event=>{
        const drag=seekDrag;
        if(!drag||event.pointerId!==drag.pointerId)return;
        updateDragPosition(event);
        const {video,fraction}=drag;
        cancelSeekDrag();
        if(stage!==drag.selected||stage.video!==video||source(video)!==drag.src||stage.feedRoute!==routeKey())return;
        const resume=drag.wasPlaying&&video.ended&&!stage.manualPause&&fraction<1;
        if(commitSeek(video,fraction)&&resume){
            // The usual replay button rewinds an ended video to zero. Resume this seek in place.
            try{video.play()?.catch(()=>{});}catch{}
        }
    },true);
    function cancelMatchingPointer(event){if(seekDrag&&event.pointerId===seekDrag.pointerId)cancelSeekDrag();}
    window.addEventListener('pointercancel',cancelMatchingPointer,true);
    seek.addEventListener('lostpointercapture',cancelMatchingPointer);
    window.addEventListener('blur',cancelSeekDrag);
    seek.addEventListener('input',()=>{if(!seekDrag&&stage?.video)commitSeek(stage.video,Number(seek.value)/1000);});
    function detachVideo(){if(!stage?.video)return;cancelSeekDrag();const v=stage.video;restoreAutoNextLoop();hide(v);v.removeAttribute('data-xi-stage');if(stage.oldPopover===null)v.removeAttribute('popover');else v.setAttribute('popover',stage.oldPopover);v.controls=stage.oldControls;stage.video=null;}
    function attachVideo(v){if(!stage||!v?.isConnected||typeof v.showPopover!=='function')return false;
        if(stage.video===v&&popOpen(v))return true;
        detachVideo();stage.video=v;stage.oldPopover=v.getAttribute('popover');stage.oldControls=v.controls;
        v.setAttribute('data-xi-stage','');v.setAttribute('popover','manual');v.controls=false;
        if(!show(v)){detachVideo();return false;}hide(hud);show(hud);enforceAutoNextLoop();
        if(stage.manualPause){stopRecovery(v);v.pause();}
        else if((stage.playRequested||settings.autoplay)&&v.readyState>=1)initialPlayback(v,stage.playRequested,true);
        return true;
    }
    function mountStage(e,explicitPlay=false){if(!e)return false;
        if(!stage)resetTimeline();
        const feedScope=scope();
        if(stage){const old=stage.video;if(old&&old!==e.video){stopRecovery(old,false);old.pause();}detachVideo();}
        stage={...e,feedScope,feedRoute:routeKey(),video:null,imageIndex:0,manualPause:!explicitPlay&&!!(e.video&&state(e.video)?.manual),playRequested:explicitPlay,advanceAttempted:false,loopObserver:null,captionAt:0,previewAt:0,prefetchAt:performance.now()+500,prefetchCount:-1,prefetchStalls:0,prefetchStatus:'',futureKeys:[]};
        if(!e.standalone&&e.article&&e.key.startsWith('node:'))stage.provisionalPost=captureProvisionalPost(e);
        root.classList.add('xi-stage');hud.classList.remove('xi-loading');show(hud);
        if(e.video)attachVideo(e.video);
        const live=cacheEntries();
        rememberCurrentPosition(stage);updateCaption(true);updatePreviews(true,live);updateHud(live);return true;
    }
    function syncStage(){if(!stage)return;
        // Preserve the selected post even if X destroys and recreates its player or article.
        let e;
        if(stage.standalone){
            e=currentStandaloneEntry(stage);
            if(!e&&stage.video)detachVideo();
        }else{
            const pin=stage.provisionalPost;
            if(pin){
                if(sameProvisionalPost(stage,pin.article)){
                    const candidate=makeEntry(pin.article);
                    if(candidate.key===stage.key||pin.value)e=candidate;
                }else if(stage.video)detachVideo();
            }else{
                const exact=articleFor(stage);
                if(exact)e=makeEntry(exact);
            }
        }
        if(e&&e.key!==stage.key){if(stage.key.startsWith('node:')&&e.anchor===stage.anchor){stage.key=e.key;delete stage.provisionalPost;stage.captionKey=undefined;stage.captionAuthorReady=false;stage.captionBodyReady=false;stage.lastLike=null;}else e=null;}
        if(stage.video&&!stage.standalone){
            const owner=postRoot(stage.video);
            const ownerId=ownStatusId(owner);
            if(!stage.video.isConnected||(e?.article&&!ownsPostNode(e.article,stage.video))||
                (ownerId&&stage.key.startsWith('post:')&&stage.key!=='post:'+ownerId))detachVideo();
        }
        if(e){stage.anchor=e.anchor;stage.article=e.article;stage.player=e.player;stage.poster=e.poster||stage.poster;stage.images=e.images;
            // A temporary absence of the video DOM must not convert a video post into text.
            if(stage.kind!=='video'||e.kind==='video'){if(stage.kind!==e.kind){stage.kind=e.kind;stage.captionKey=undefined;} }
            stage.imageIndex=clamp(stage.imageIndex,0,Math.max(0,stage.images.length-1));
            if(stage.video&&!stage.video.isConnected)detachVideo();
            if(e.video&&(stage.video!==e.video||!popOpen(e.video)))attachVideo(e.video);
        }
        if(!stage.prefetchProbe){rememberCurrentPosition(stage);updateCaption();}
        const v=stage.video;
        if(v&&stage.manualPause){if(!v.paused){stopRecovery(v);v.pause();}}
        else if(v&&!document.hidden&&(settings.autoplay||stage.playRequested))initialPlayback(v);
        restoreProbePlayback();
        // Reuse only a snapshot taken in this call, when prefetch did not scroll.
        const currentLive=maybePrefetch();
        updateHud(currentLive);
    }
    function exitStage(){if(stage?.prefetchProbe)finishProbe('退出沉浸',true);ticket++;busy=false;if(stage?.video&&stage.manualPause)stopRecovery(stage.video);detachVideo();stage=null;hide(hud);hud.classList.remove('xi-loading','xi-hide-controls');root.classList.remove('xi-stage','xi-controls-off');$('.xi-caption',hud).hidden=true;if(document.fullscreenElement===root||document.fullscreenElement===fullHost)document.exitFullscreen().catch(()=>{});}
    function toggleStage(){if(stage||busy)return exitStage();const e=bestEntry();if(!e)return notify('请先滚动到一个帖子');mountStage(e);}
    function toggleFullscreen(){if(document.fullscreenElement){document.exitFullscreen().catch(()=>notify('无法退出全屏'));return;}if(!stage)toggleStage();if(!stage)return;if(!fullHost.requestFullscreen)return notify('浏览器不支持全屏，请使用 F11');fullHost.requestFullscreen().catch(()=>notify('浏览器拒绝全屏，请使用 F11'));}
    document.addEventListener('fullscreenchange',()=>{
        cancelSeekDrag();
        if(!stage)return;const selected=stage,v=stage.video;
        hide(hud);if(v){hide(v);if(!show(v))detachVideo();}show(hud);updateHud();
        refreshFeedGeometry();setTimeout(()=>{if(stage===selected){refreshFeedGeometry();maybePrefetch();}},350);
    });
    let resizeTimer;
    window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(stage){refreshFeedGeometry();maybePrefetch();}},250);});
    // Suppress other timeline videos only while a stage is open; do not fight the user's current pause.
    document.addEventListener('play',e=>{const v=e.target;if(stage&&v instanceof HTMLVideoElement&&v!==stage.video&&v.closest(POST)){stopRecovery(v,false);v.pause();}},true);
    document.addEventListener('ended',e=>{
        const v=e.target;
        if(!stage||busy||seekDrag||document.hidden||!settings.autoNext||stage.manualPause||stage.advanceAttempted||v!==stage.video||!v.ended)return;
        stage.advanceAttempted=true;
        stopRecovery(v,false);
        navigate(1);
    },true);
    async function navigate(dir,chosenKey=null){
        if(busy)return;
        cancelSeekDrag();
        if(stage?.prefetchProbe)finishProbe('切换帖子',true);
        const original=stage||bestEntry(),inStage=!!stage,startList=entries();
        if(!original)return;
        if(inStage)cacheEntries(startList);
        const index=startList.findIndex(e=>e.key===original.key),known=new Set(startList.map(e=>e.key));
        if(chosenKey===original.key)return;
        const wanted=chosenKey||(inStage?relativeKeys(original.key,dir)[0]:null);
        if(wanted&&inStage){const i=timelineKeys.indexOf(wanted),j=timelineKeys.indexOf(original.key);if(i>=0&&j>=0)dir=i<j?-1:1;}
        let target=wanted?startList.find(e=>e.key===wanted):index>=0?startList[index+dir]:null;
        const sc=timelineScroll(original.anchor),oldY=feedY(sc),oldAnchor=original.anchor;busy=true;const myTicket=++ticket;if(stage)renderMedia();
        try{
            // Try the cached location first when X has recycled the exact requested post.
            if(!target&&wanted&&inStage){const saved=previewCache.get(wanted),y=saved?.y;if(Number.isFinite(y)&&saved.scrollId===sc.id){feedTo(sc,Math.max(0,y-sc.height*.3));await wait(450);if(myTicket!==ticket)return;const list=entries();cacheEntries(list);target=list.find(e=>e.key===wanted);}}
            for(let i=0;!target&&i<5;i++){
                feedBy(timelineScroll(original.anchor),dir*Math.round(sc.height*.75));await wait(450);if(myTicket!==ticket)return;
                const list=entries(),idx=list.findIndex(e=>e.key===original.key);if(inStage)cacheEntries(list);
                if(wanted){target=list.find(e=>e.key===wanted);continue;}
                if(idx>=0)target=list[idx+dir];
                else if(inStage){const live=new Map(list.map(e=>[e.key,e]));target=relativeKeys(original.key,dir).map(k=>live.get(k)).find(Boolean);}
                else {const possible=list.filter(e=>e.key!==original.key&&(oldAnchor?.isConnected?Boolean(oldAnchor.compareDocumentPosition(e.anchor)&(dir>0?Node.DOCUMENT_POSITION_FOLLOWING:Node.DOCUMENT_POSITION_PRECEDING)):!known.has(e.key)));target=dir>0?possible[0]:possible.at(-1);}
            }
            if(myTicket!==ticket)return;
            if(!target||!target.anchor.isConnected){if(inStage&&sc.el.isConnected)feedTo(sc,oldY);notify(wanted?'原帖暂未恢复，保留当前帖子；可稍后再试':'暂无更多帖子，沉浸模式保持开启');return;}
            const targetScroll=timelineScroll(target.anchor);feedTo(targetScroll,feedPosition(target.anchor,targetScroll)-Math.max(0,(targetScroll.height-box(target.anchor).height)/2));
            if(inStage){mountStage(target,true);}
            else if(target.video)initialPlayback(target.video,true);
        }finally{if(myTicket===ticket){busy=false;if(stage)updateHud();}}
    }

    function dispatch(cmd) {
        switch(cmd) {
            case 'stage':toggleStage();break;case 'clean':toggleClean();break;
            case 'prev':navigate(-1);break;case 'next':navigate(1);break;
            case 'play':togglePlay();break;case 'back':changeTime(-5);break;case 'forward':changeTime(5);break;
            case 'mute':toggleMute();break;case 'slower':changeRate(-0.25);break;case 'faster':changeRate(0.25);break;
            case 'fit':cycleFit();break;case 'full':toggleFullscreen();break;case 'caption':toggleCaption();break;
            case 'like':toggleLike();break;case 'follow':followAuthor();break;
            case 'caption-expand':if(stage&&settings.captionMode==='overlay'){const on=hud.classList.toggle('xi-caption-expanded');const b=$('[data-cmd="caption-expand"]',hud);b.setAttribute('aria-pressed',String(on));b.textContent=on?'收起':'全文';if(on){const selected=stage;holdCurrent(selected,5000);if(!selected.captionBodyReady&&!selected.actionBusy){selected.actionBusy=true;restoreCurrent(selected,postBody).then(()=>{if(stage===selected)updateCaption(true);}).finally(()=>{selected.actionBusy=false;});}}}break;
            case 'queue-expand':if(stage&&settings.captionMode==='overlay'){const on=hud.classList.toggle('xi-queue-expanded');const b=$('[data-cmd="queue-expand"]',hud);b.setAttribute('aria-pressed',String(on));b.textContent=on?'收起':'展开';}break;
            case 'diagnostics':diagnostics();break;case 'previews':togglePreviews();break;case 'prefetch-now':manualPrefetch();break;case 'full-compat':if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});notify('按 F11 使用浏览器全屏；保持沉浸模式');break;case 'auto-next':toggleAutoNext();break;case 'volup':changeVolume(.05);break;case 'voldown':changeVolume(-.05);break;
            case 'controls':if(stage){const hidden=hud.classList.toggle('xi-hide-controls');root.classList.toggle('xi-controls-off',hidden);notify(hidden?'已隐藏控件，按 X 恢复':'已显示控件');}break;
        }
    }
    [launch,hud].forEach(el=>el.addEventListener('click',e=>{
        const preview=e.target.closest('button[data-preview-key]');if(preview){e.preventDefault();e.stopPropagation();preview.blur();navigate(1,preview.dataset.previewKey);return;}
        const b=e.target.closest('button[data-cmd]');if(!b)return;
        e.preventDefault();e.stopPropagation();b.blur();dispatch(b.dataset.cmd);
    }));
    // 视频画面点击暂停/继续，不让 X 原来的点击动作再触发一次。
    window.addEventListener('click',e=>{
        if(stage&&e.target===stage.video){e.preventDefault();e.stopImmediatePropagation();togglePlay();}
    },true);
    function isTyping(e) {
        // Keep the player's letter shortcuts after tabbing to its seek bar. Arrow keys stay native.
        if(e.target===seek)return false;
        return e.composedPath().some(el=>el instanceof Element && (el.matches('input,textarea,select,[role="textbox"]') || el.isContentEditable));
    }
    const keys={w:'prev',s:'next',a:'back',d:'forward',' ':'play',f:'like',t:'stage',r:'mute',q:'slower',e:'faster',z:'fit',x:'controls',c:'caption',g:'full',v:'previews',b:'auto-next'};
    window.addEventListener('keydown',e=>{
        if(e.isComposing||isTyping(e))return;const k=e.key.toLowerCase();
        if(e.altKey&&e.shiftKey&&!e.ctrlKey&&!e.metaKey&&k==='x'){e.preventDefault();e.stopImmediatePropagation();if(!e.repeat)toggleClean();return;}
        if(e.ctrlKey||e.metaKey||e.altKey)return;
        if(k==='escape'&&(stage||busy)){e.preventDefault();e.stopImmediatePropagation();exitStage();return;}
        if(!stage&&!busy&&k!=='t'&&k!=='g')return;
        if(!stage&&!busy&&!bestEntry())return;
        const cmd=e.shiftKey?({q:'voldown',e:'volup',f:'follow',c:'caption-expand',v:'queue-expand',s:'prefetch-now',g:'full-compat',b:'diagnostics'}[k]||null):keys[k];if(!cmd)return;
        e.preventDefault();e.stopImmediatePropagation();
        if(e.repeat&&['prev','next','play','stage','full','mute','fit','controls','caption','like','follow','caption-expand','queue-expand','previews','auto-next','prefetch-now','full-compat','diagnostics'].includes(cmd))return;
        dispatch(cmd);
    },true);

    window.addEventListener('wheel',e=>{
        if(!stage&&!busy)return;
        if(e.target instanceof Element && e.target.closest('#xi-hud .xi-bottom,#xi-hud .xi-caption,#xi-hud .xi-previews,#xi-hud .xi-text-post'))return;
        if(e.ctrlKey)return;
        e.preventDefault();e.stopImmediatePropagation();
        if(Math.abs(e.deltaY)<25||Date.now()-wheelStamp<750||busy)return;
        wheelStamp=Date.now();navigate(e.deltaY>0?1:-1);
    },{capture:true,passive:false});

    GM_registerMenuCommand('切换沉浸帖子 (T)',toggleStage);
    GM_registerMenuCommand('切换极简宽屏 (Alt+Shift+X)',toggleClean);
    GM_registerMenuCommand('切换自动播放',toggleAutoplay);
    GM_registerMenuCommand('调整普通页面宽度',changeWidth);
    GM_registerMenuCommand('切换画面比例 (Z)',cycleFit);
    GM_registerMenuCommand('切换文案模式 (C)',toggleCaption);
    GM_registerMenuCommand('切换当前布局播放队列 (V)',togglePreviews);
    GM_registerMenuCommand('切换播完自动下一帖 (B)',toggleAutoNext);
    GM_registerMenuCommand('关注当前原帖作者 (Shift+F)',followAuthor);
    GM_registerMenuCommand('切换后续自动预加载',togglePreload);
    GM_registerMenuCommand('立即补充预览 (Shift+S)',manualPrefetch);
    GM_registerMenuCommand('浏览器全屏兼容提示 (Shift+G)',()=>dispatch('full-compat'));
    GM_registerMenuCommand('查看预加载诊断 (Shift+B)',diagnostics);
    setInterval(()=>{if(stage)syncStage();else scan();},300);
})();
