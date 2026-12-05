const matches = require('./fixture-selectors.cjs');
const decode = s => s.replace(/&nbsp;/g,'\u00a0').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"');
class Text {
 constructor(value){this.textContent=value;this.nodeValue=value;this.data=value;this.nodeType=3;this.parentElement=null;}
 get parentNode(){return this.parentElement;}
 cloneNode(){return new Text(this.textContent);}
 remove(){this.parentElement?.removeChild(this);}
}
class El {
 constructor(tag,document){this.tagName=tag.toUpperCase();this.nodeName=this.tagName;this.localName=tag.toLowerCase();this.nodeType=1;this.ownerDocument=document;this.attrs=new Map();this.childNodes=[];this.parentElement=null;this.handlers=new Map();this.scrollTop=0;this.clientHeight=800;this.scrollHeight=800;this.clientTop=0;
 this.style={setProperty(k,v){this[k]=v},removeProperty(k){delete this[k]}};
 const cls=(list)=>this.setAttribute('class',[...new Set(list)].join(' '));
 const classes=()=> (this.getAttribute('class')||'').split(/\s+/).filter(Boolean);
 this.classList={add:(...s)=>cls([...classes(),...s]), remove:(...s)=>cls(classes().filter(k=>!s.includes(k))),contains:x=>classes().includes(x),toggle:(x,force)=>{const f=force??!classes().includes(x);f?this.classList.add(x):this.classList.remove(x);return f;}};
 this.dataset=new Proxy({}, {get:(_,k)=>this.getAttribute('data-'+k.replace(/[A-Z]/g,s=>'-'+s.toLowerCase()))??undefined, set:(_,k,v)=>{this.setAttribute('data-'+k.replace(/[A-Z]/g,s=>'-'+s.toLowerCase()),v);return true;}});
 }
 get attributes(){return [...this.attrs].map(([name,value])=>({name,value}));}
 get children(){return this.childNodes.filter(x=>x.nodeType===1);}
 get tag(){return this.tagName;}
 get firstChild(){return this.childNodes[0]||null;}
 get firstElementChild(){return this.children[0]||null;}
 get nextElementSibling(){const cs=this.parentElement?.children; return cs?.[cs.indexOf(this)+1]??null;}
 get parentNode(){return this.parentElement;}
 get isConnected(){for(let p=this;p;p=p.parentElement)if(p===this.ownerDocument.documentElement)return true;return false;}
 get id(){return this.getAttribute('id')||'';} set id(x){this.setAttribute('id',x);}
 get className(){return this.getAttribute('class')||'';} set className(x){this.setAttribute('class',x);}
 get href(){const h=this.getAttribute('href');return h===null?'':new URL(h,this.ownerDocument.location.href).href;} set href(v){this.setAttribute('href',v);}
 get src(){return this.getAttribute('src')||'';} set src(x){this.setAttribute('src',x);}
 get hidden(){return this.hasAttribute('hidden');}set hidden(x){if(x)this.setAttribute('hidden','');else this.removeAttribute('hidden');}
 get disabled(){return this.hasAttribute('disabled');}set disabled(x){if(x)this.setAttribute('disabled','');else this.removeAttribute('disabled');}
 get alt(){return this.getAttribute('alt')||'';} set alt(x){this.setAttribute('alt',x);}
 get lang(){return this.getAttribute('lang')||'';}
 removeAttribute(k){this.attrs.delete(k);}
 hasAttribute(k){return this.attrs.has(k);}
 getAttribute(k){return this.attrs.get(k)??null;}
 setAttribute(k,v){this.attrs.set(k,String(v));}
 toggleAttribute(k,state){if(state)this.setAttribute(k,'');else this.removeAttribute(k);}
 append(...nodes){for(let n of nodes){if(typeof n==='string')n=new Text(n);if(n.nodeType===11){this.append(...[...n.childNodes]);continue;}n.remove();this.childNodes.push(n);n.parentElement=this;}}
 prepend(...ns){for(let n of ns.reverse())this.insertBefore(n,this.firstChild);}
 appendChild(n){this.append(n);return n;}
 removeChild(n){const i=this.childNodes.indexOf(n);if(i<0)throw Error('not a child');this.childNodes.splice(i,1);n.parentElement=null;return n;}
 remove(){this.parentElement?.removeChild(this);}
 replaceWith(n){if(!this.parentElement)return;this.parentElement.insertBefore(n,this);this.remove();}
 replaceChildren(...ns){for(const n of [...this.childNodes])this.removeChild(n);this.append(...ns);}
 insertBefore(n,ref){if(!ref)return this.appendChild(n);if(n===ref)return n;n.remove();const i=this.childNodes.indexOf(ref);if(i<0)throw Error('missing before');this.childNodes.splice(i,0,n);n.parentElement=this;return n;}
 get textContent(){return this.childNodes.map(x=>x.textContent).join('');}set textContent(v){this.replaceChildren(...(v?[new Text(String(v))]:[]));}
 get innerText(){return this.textContent;}
 get innerHTML(){return this.childNodes.map(n=>n.nodeType===3?n.textContent:'<'+n.localName+'>'+n.innerHTML+'</'+n.localName+'>').join('');}
 set innerHTML(v){this.replaceChildren();const stack=[this];for(const tok of v.match(/<[^>]+>|[^<]+/gs)||[]){let p=stack.at(-1);if(tok.startsWith('</')){stack.pop();continue;}if(!tok.startsWith('<')){p.append(decode(tok));continue;}const [,tag,rest]=tok.match(/^<([^\s/>]+)(.*)>$/s),e=this.ownerDocument.createElement(tag);for(const [,k,q,uq] of rest.matchAll(/([^=\s/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g))e.setAttribute(k,decode(q??uq??''));p.append(e);if(!['img','br','input','hr','source','meta','link','wbr'].includes(tag.toLowerCase())&&!tok.endsWith('/>'))stack.push(e);}}
 getBoundingClientRect(){return {left:0,top:0,right:500,bottom:300,width:500,height:300};}
 contains(n){for(let p=n;p;p=p.parentElement)if(p===this)return true;return false;}
 matches(s){return matches(this,s);}
 closest(s){for(let p=this;p;p=p.parentElement)if(p.matches(s))return p;return null;}
 querySelectorAll(s){const out=[];function walk(n){for(const c of n.children){if(c.matches(s))out.push(c);walk(c);}}walk(this);return out;}
 querySelector(s){return this.querySelectorAll(s)[0]||null;}
 compareDocumentPosition(other){const all=[this.ownerDocument.documentElement,...this.ownerDocument.querySelectorAll('*')];return all.indexOf(this)<all.indexOf(other)?4:2;}
 cloneNode(deep){const e=new El(this.tagName,this.ownerDocument);for(const [k,v] of this.attrs)e.setAttribute(k,v);if(deep)e.append(...this.childNodes.map(n=>n.cloneNode(true)));return e;}
 addEventListener(t,h){if(!this.handlers.has(t))this.handlers.set(t,[]);this.handlers.get(t).push(h);}
 click(){if(this.disabled)return;const e={type:'click',target:this,preventDefault(){},stopPropagation(){}};for(const f of this.handlers.get('click')||[])f.call(this,e);}
 blur(){} pause(){this.paused=true;} showPopover(){this.open=true;} hidePopover(){this.open=false;} scrollTo({top}){this.scrollTop=top;}
}
function makeDoc(){const d={location:new URL('https://x.com/home'),addEventListener(){},createElement(t){return new El(t,d);},createTextNode(t){return new Text(t)},createDocumentFragment(){const f=new El('fragment',d);f.nodeType=11;return f;}, querySelectorAll(s){return [...(this.documentElement.matches(s)?[this.documentElement]:[]),...this.documentElement.querySelectorAll(s)];},querySelector(s){return this.querySelectorAll(s)[0]||null;}};d.documentElement=d.createElement('html');d.body=d.createElement('body');d.documentElement.append(d.body);d.scrollingElement=d.documentElement;return d;}
module.exports={makeDoc,El,Text};
