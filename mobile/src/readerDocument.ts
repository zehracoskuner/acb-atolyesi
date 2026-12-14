import type { ReaderBlock, ReaderLocation, ReaderPalette, ReaderPrefs } from './readerModel';
import { proseBlocks, proseGutter, proseSerif, proseTitle, proseWidth } from './proseStyle';
export type ReaderDocumentData = { title: string; author: string; authorLink?: boolean; media?: { type: string; url: string; caption?: string }[]; number: string; blocks: ReaderBlock[]; preview: boolean; offline?: boolean; previous: boolean; next: boolean; preface?: string; focusByDefault?: boolean; protectedText?: boolean };
const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const json = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
const quoteAttributes = (block: ReaderBlock) => block.index < 0 || !block.paragraphId ? '' :
  ` data-quote-block="${escape(block.id)}" data-quote-index="${block.index}" data-quote-paragraph="${escape(block.paragraphId)}"`;
const paragraphMarker = (block: ReaderBlock) => block.index < 0 || !block.text ? '' :
  `<button class="marker" type="button" data-paragraph="${block.index}" data-passage="${escape(block.paragraphId || '')}" aria-label="${block.index + 1}. paragrafa yorum yaz" aria-expanded="false"><span class="marker-bubble" aria-hidden="true">+</span></button>`;
const actionIcon = (path: string) => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
const chapterActions = `<div class="chapter-actions">
  <button data-action="like" id="like" aria-label="Bölümü beğen" aria-pressed="false">
    ${actionIcon('M20.8 8.6c0 4.1-8.8 9.7-8.8 9.7S3.2 12.7 3.2 8.6a4.6 4.6 0 0 1 8.8-1.8 4.6 4.6 0 0 1 8.8 1.8Z')}<span>Beğen</span>
  </button>
  <button data-action="comments" id="comments">
    ${actionIcon('M20.5 11.5a8.5 8.5 0 0 1-12.2 7.6L4 20.5l1.4-4.3a8.5 8.5 0 1 1 15.1-4.7Z')}<span>Bölüm yorumları</span>
  </button>
  <button data-action="info">${actionIcon('M12 11v5m0-8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z')}<span>Eser bilgisi</span></button>
</div>`;
export function readerDocument(data: ReaderDocumentData, prefs: ReaderPrefs, palette: ReaderPalette, scale: number, location: ReaderLocation) {
  return `<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src https:; style-src 'unsafe-inline'; script-src 'unsafe-inline';"><style>
*{box-sizing:border-box}html{overflow-anchor:none;background:${palette.paper};color:${palette.ink};scroll-behavior:auto}body{margin:0;font-family:${proseSerif};-webkit-text-size-adjust:100%}main{max-width:${proseWidth}px;margin:auto;padding:clamp(12px,4vw,30px) ${proseGutter}px 40px}header{padding:4px 0 clamp(12px,4vw,28px)}header h1{${proseTitle};margin:10px 0}header p{font:calc(14px * var(--scale,1)) system-ui;color:var(--muted);letter-spacing:.08em}button{font:inherit;color:var(--accent);background:transparent;border:1px solid var(--line);border-radius:12px;min-height:48px;padding:10px 16px;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid var(--accent);outline-offset:3px}.author{border:0;padding:4px 0;text-align:left;font:calc(15px * var(--scale,1)) system-ui}.block{position:relative}p,div{overflow-wrap:anywhere}${proseBlocks}article{line-height:var(--spacing);text-align:left}.prose{display:flow-root;white-space:pre-wrap}.prose p:empty,.prose div:empty{min-height:1em}.prose p[style*="justify"],.prose div[style*="justify"]{text-align:left!important}img{display:block;width:100%;max-width:100%;height:auto;aspect-ratio:4/3;object-fit:contain}.media{font:14px/1.6 system-ui;color:var(--muted)}.media figure{margin:24px 0}.media a{display:block;min-height:48px;padding:12px}pre{white-space:pre-wrap;font-family:inherit}a{color:var(--accent)}hr{border:0;border-top:1px solid var(--line);margin:2em 25%}
article{padding-inline-end:22px}
.marker{position:absolute;inset-inline-end:-44px;inset-block-end:0;display:flex;justify-content:center;align-items:flex-end;width:44px;height:44px;max-height:100%;min-height:0;padding:0 0 3px;border:0;border-radius:8px;color:var(--muted);touch-action:manipulation;-webkit-tap-highlight-color:transparent}
.marker-bubble{display:grid;place-items:center;position:relative;min-width:21px;height:19px;padding-inline:3px;border:1px solid var(--line);border-radius:6px;color:inherit;background:var(--paper);font:600 12px/1 system-ui;font-variant-numeric:tabular-nums;pointer-events:none}
.marker-bubble::after{content:'';position:absolute;inset-inline-start:4px;bottom:-3px;width:4px;height:4px;background:inherit;border:inherit;border-width:0 0 1px 1px;transform:skewY(-35deg)}
.marker.has-comments,.marker[aria-expanded="true"]{color:var(--accent)}
.marker.has-comments .marker-bubble,.marker[aria-expanded="true"] .marker-bubble{background:var(--soft);border-color:currentColor}
.marker:active .marker-bubble{background:var(--soft);border-color:currentColor}
.marker:focus-visible{outline:none}
.marker:focus-visible .marker-bubble{outline:2px solid var(--accent);outline-offset:3px}
.markers-off article{padding-inline-end:0}
.markers-off .marker{display:none}
.focus-mode .marker:not(.has-comments):not([aria-expanded="true"]){visibility:hidden}
footer{border-top:1px solid var(--line);margin-top:32px;padding-top:28px;display:grid;gap:12px;font:calc(16px * var(--scale,1))/1.6 system-ui}footer p{text-align:center;color:var(--muted)}
footer button{border:0}footer>button:not(.primary){background:var(--soft)}.primary{background:var(--accent);color:var(--onAccent)}.copyright{font-size:12px}
::selection{background:var(--selection);color:var(--ink)}
.marker{color:var(--marker)}.block[data-bookmarked]::before{content:'';position:absolute;inset-inline-start:-13px;inset-block-start:4px;width:7px;height:13px;background:var(--bookmark);clip-path:polygon(0 0,100% 0,100% 100%,50% 75%,0 100%)}
.reader-access{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);padding:0;min-height:0}.reader-access:focus-visible{position:relative;width:auto;height:auto;min-height:44px;clip-path:none}
.chapter-discussion{border-top:1px solid var(--line);padding-top:16px;margin-top:12px}.chapter-discussion h2{font:600 1.25em ${proseSerif};margin:0 0 12px}.chapter-discussion p{text-align:start;margin:0;color:var(--ink)}.chapter-discussion [aria-live]{color:var(--muted)}
.reader-comment{padding:12px 0;border-bottom:1px solid var(--line)}.reader-comment p{white-space:pre-wrap}.reader-comment strong{display:block;color:var(--muted);font-size:.85em}.reader-comment details{margin-top:5px}.reader-comment details .reader-comment{padding-inline-start:14px;border-bottom:0;border-inline-start:1px solid var(--line)}.reader-comment summary{cursor:pointer;min-height:44px;align-content:center;color:var(--accent)}.discussion-buttons{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.discussion-buttons button{min-height:44px;padding:6px 9px}
.chapter-actions{display:flex;flex-wrap:wrap;gap:7px}.chapter-actions button{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:44px;padding:6px 11px;border-radius:24px;color:var(--ink);font:500 calc(13px * var(--scale,1))/1.35 system-ui}.chapter-actions svg{width:16px;height:16px;flex:none}.chapter-actions button[aria-pressed="true"]{background:var(--soft);color:var(--accent)}.chapter-actions button[aria-pressed="true"] svg{fill:currentColor}.chapter-actions button:active{background:var(--soft)}.chapter-actions button:disabled{opacity:.55}
</style></head><body class="${prefs.markers ? '' : 'markers-off'}${data.focusByDefault ? ' focus-mode' : ''}"><main><header><p>${escape(data.number)}</p><h1>${escape(data.title)}</h1>${data.authorLink ? `<button class="author" data-action="author">${escape(data.author)}</button>` : `<span class="author">${escape(data.author)}</span>`}</header><article id="text">${data.blocks.map(b => `<section class="block" data-block="${escape(b.id)}" data-index="${b.index}"><div class="prose"${quoteAttributes(b)}>${b.html}</div>${paragraphMarker(b)}</section>`).join('')}</article>${!data.preview && data.media?.length ? `<section class="media" aria-label="Yazarın paylaştığı medya">${data.media.filter(m => /^https:\/\//.test(m.url)).map(m => `<figure>${m.type === "image" ? `<img src="${escape(m.url)}" alt="${escape(m.caption || "Yazarın paylaştığı görsel")}">` : `<a href="${escape(m.url)}">${m.type === "spotify" ? "Spotify’da dinle" : "YouTube’da aç"} ↗</a>`}<figcaption>${escape(m.caption || "")}</figcaption></figure>`).join("")}</section>` : ""}<footer>
${data.preview ? '<p>Devamını okumak için giriş yap.</p><button class="primary" data-action="register">Kayıt ol</button><button data-action="login">Giriş yap</button>' : data.next ? '<button class="primary" data-action="next">Sonraki bölüm →</button>' : '<p>Yayınlanan son bölüme geldin</p>'}
${data.previous ? '<button data-action="previous">Önceki bölüm</button>' : ''}${data.offline ? '' : `${chapterActions}<section class="chapter-discussion" aria-labelledby="chapter-discussion-title"><h2 id="chapter-discussion-title">Bölüm yorumları</h2><div id="comment-items"></div><p id="comment-status" aria-live="polite"></p><div class="discussion-buttons"><button id="comment-more" data-action="comments-more" hidden>Daha fazla yorum</button><button data-action="comments">Yorum yaz ve yanıtla</button></div></section>`}
<p class="copyright">Bu eserin hakları yazarına aittir.</p></footer></main><script>
(function(){
const send=data=>{if(window.ReactNativeWebView)window.ReactNativeWebView.postMessage(JSON.stringify(data));else parent.postMessage({reader:true,...data},'*')};
const article=document.getElementById('text'), blocks=[...article.querySelectorAll('.block')], markers=[...article.querySelectorAll('.marker')];
const footer=document.querySelector('footer'), discussion=document.querySelector('.chapter-discussion');
const access=document.createElement('button');access.className='reader-access';access.type='button';access.dataset.action='text-tap';access.textContent='Okuma araçlarını aç veya kapat';document.querySelector('main').prepend(access);
let ready=false, restoring=false, lastY=0, saved=${json(location)}, frame=0, pendingScroll=false;
let activeMarker=null, markerOrigin=null;
function top(el){return el.getBoundingClientRect().top+window.scrollY}
let layoutCache=null;
function metrics(){if(layoutCache)return layoutCache;return layoutCache=blocks.map(b=>{const prose=b.querySelector('.prose');return {block:b,top:top(prose),height:prose.offsetHeight}})}
function textOffset(y,m){return m.reduce((sum,b)=>sum+Math.max(0,Math.min(b.height,y-b.top)),0)}
function capture(){const m=metrics(),total=m.reduce((n,b)=>n+b.height,0),last=m[m.length-1];const endY=last?last.top+last.height-innerHeight:0;const range=Math.max(1,textOffset(endY,m));const y=scrollY;const b=m.find(b=>b.top+b.height>y)||last;return {scrollPosition:Math.max(0,Math.min(100,textOffset(y,m)/range*100)),anchor:y<=top(article)?undefined:b?{id:b.block.dataset.block,paragraphId:b.block.querySelector('.prose')?.dataset.quoteParagraph||undefined,fraction:Math.max(0,Math.min(1,(y-b.top)/Math.max(1,b.height)))}:undefined}}
function restore(p){restoring=true;pendingScroll=false;const m=metrics();const matches=p.anchor?m.filter(b=>p.anchor.paragraphId ? b.block.querySelector('.prose')?.dataset.quoteParagraph===p.anchor.paragraphId : b.block.dataset.block===p.anchor.id):[];const b=matches.length===1?matches[0]:null;let y=0;if(b)y=b.top+b.height*p.anchor.fraction;else if(p.scrollPosition>0&&m.length){const last=m[m.length-1],range=Math.max(1,textOffset(last.top+last.height-innerHeight,m));let wanted=range*p.scrollPosition/100;for(const item of m){if(wanted<=item.height){y=item.top+wanted;break}wanted-=item.height}}window.scrollTo(0,y);lastY=scrollY;requestAnimationFrame(()=>{saved=capture();restoring=false})}
let layoutStyle='';
window.readerPrefs=function(p,c,scale){
  for(const key of ['paper','ink','muted','accent','line','soft','onAccent','marker','selection','bookmark'])document.documentElement.style.setProperty('--'+key,c[key]);
  document.documentElement.style.background=c.paper;document.documentElement.style.color=c.ink;
  const style=JSON.stringify([p.size,p.spacing,p.serif,p.markers,scale]);if(style===layoutStyle)return;layoutStyle=style;
  const anchor=ready?capture():saved, endOffset=ready&&scrollY>=top(footer)?scrollY-top(footer):null;
  restoring=true;layoutCache=null;document.body.style.fontSize=p.size*scale+'px';document.body.style.fontFamily=p.serif?'Georgia, serif':'system-ui, sans-serif';document.documentElement.style.setProperty('--spacing',p.spacing);document.documentElement.style.setProperty('--scale',scale);document.body.classList.toggle('markers-off',!p.markers);
  requestAnimationFrame(()=>{if(endOffset===null)restore(anchor);else{scrollTo(0,top(footer)+endOffset);lastY=scrollY;saved=capture();restoring=false}});
};
window.readerJump=function(location){if(!ready){saved=location;return}restore(location);requestAnimationFrame(()=>send({position:capture()}))};
window.readerBookmark=function(){if(ready)send({action:'bookmark-position',position:capture()})};
window.readerTools=function(visible){document.body.classList.toggle('focus-mode',!visible)};
window.readerBookmarks=function(ids){const marked=new Set(ids);for(const block of blocks)block.toggleAttribute('data-bookmarked',marked.has(block.dataset.block))};
window.readerCounts=function(counts){
  for(const button of markers){
    const index=Number(button.dataset.paragraph), count=counts[index]||0;
    button.classList.toggle('has-comments',count>0);
    button.firstElementChild.textContent=count>99?'99+':count>0?String(count):'+';
    button.setAttribute('aria-label',count>0?(index+1)+'. paragraf, '+count+' yorum':(index+1)+'. paragrafa yorum yaz');
  }
};
function findMarker(passage){
  return markers.find(button=>passage.paragraphId?button.dataset.passage===passage.paragraphId:Number(button.dataset.paragraph)===passage.index);
}
window.readerDiscussion=function(passage){
  const previous=activeMarker;
  activeMarker=passage?findMarker(passage):null;
  if(previous && previous!==activeMarker)previous.setAttribute('aria-expanded','false');
  if(activeMarker)activeMarker.setAttribute('aria-expanded','true');
  if(passage || !previous || !markerOrigin)return;
  const origin=markerOrigin;
  markerOrigin=null;
  requestAnimationFrame(()=>{
    const button=findMarker(origin);
    if(!button || activeMarker || !button.getClientRects().length)return;
    restoring=true;
    scrollTo(0,top(button.parentElement.querySelector('.prose'))+origin.offset);
    button.focus({preventScroll:true});
    lastY=scrollY;
    saved=capture();
    restoring=false;
  });
};
window.readerLike=function(liked,count,busy){const b=document.getElementById('like');if(b){b.querySelector('span').textContent=(liked?'Beğenildi':'Beğen')+(count===null?'':' · '+Math.max(0,count));b.disabled=!!busy;b.setAttribute('aria-label',liked?'Beğeniyi geri al':'Bölümü beğen');b.setAttribute('aria-pressed',liked)}};
window.readerTotal=function(total){const label=document.querySelector('#comments span');if(label)label.textContent='Bölüm yorumları'+(total===null?'':' ('+total+')')};
let displayedComments='';
function commentNode(comment){
  const item=document.createElement('div');item.className='reader-comment';
  const author=document.createElement('strong'), text=document.createElement('p');author.textContent=comment.author;text.textContent=comment.content;
  item.append(author,text);
  if(comment.replies?.length){const details=document.createElement('details'), label=document.createElement('summary');label.textContent=comment.replies.length+' yanıt';details.append(label,...comment.replies.map(commentNode));item.append(details)}
  return item;
}
window.readerComments=function(state){
  if(!discussion)return;
  const items=document.getElementById('comment-items'), status=document.getElementById('comment-status'), more=document.getElementById('comment-more');
  const serialized=JSON.stringify(state.items);
  if(serialized!==displayedComments){displayedComments=serialized;items.replaceChildren(...state.items.map(commentNode))}
  status.textContent=state.error||(state.loading?'Yorumlar yükleniyor…':(!state.items.length?'Henüz yorum yok.':''));
  more.hidden=!state.more&&!state.error;more.disabled=state.loading;more.textContent=state.error?'Yorumları tekrar yükle':'Daha fazla yorum';
};
if(discussion){const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting)){observer.disconnect();send({action:'comments-visible'})}});observer.observe(discussion)}
document.querySelectorAll('img').forEach(img=>{const w=Number(img.getAttribute('width')),h=Number(img.getAttribute('height'));if(w>0&&h>0)img.style.aspectRatio=w+'/'+h});
window.readerPrefs(${json(prefs)},${json(palette)},${scale});
let tap=null;
if(${!!data.protectedText}){
  const touchesText=()=>{const selected=getSelection();return selected?.rangeCount&&selected.getRangeAt(0).intersectsNode(article)};
  for(const name of ['copy','cut','dragstart','contextmenu'])document.addEventListener(name,e=>{if(article.contains(e.target)||touchesText())e.preventDefault()});
  document.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&['a','c','x'].includes(e.key.toLowerCase()))e.preventDefault()});
}
document.addEventListener('pointerdown',e=>{if(!e.isPrimary){tap=null;return}tap={id:e.pointerId,x:e.clientX,y:e.clientY,at:performance.now(),selection:!getSelection()?.isCollapsed}});
document.addEventListener('pointermove',e=>{if(tap?.id===e.pointerId&&Math.hypot(e.clientX-tap.x,e.clientY-tap.y)>9)tap=null});
document.addEventListener('pointercancel',()=>{tap=null});
document.addEventListener('contextmenu',()=>{tap=null});
document.addEventListener('click',e=>{
  const button=e.target.closest('button');
  if(button?.matches('.marker')){
    const index=Number(button.dataset.paragraph), paragraphId=button.dataset.passage||undefined;
    markerOrigin={index,paragraphId,offset:scrollY-top(button.parentElement.querySelector('.prose'))};
    send({paragraph:index,paragraphId,position:capture()});
  }else if(button?.id==='comments'){discussion?.scrollIntoView({block:'start'});send({action:'comments-visible'});}
  else if(button?.dataset.action)send({action:button.dataset.action});
  const link=e.target.closest('a');if(link){e.preventDefault();send({link:link.href})}
  if(!button&&!link&&!e.target.closest('summary')&&tap&&!tap.selection&&performance.now()-tap.at<380&&getSelection()?.isCollapsed)send({action:'text-tap'});
  tap=null;
});
let lastSelection='';
// Hermes cannot serialize compiled functions as source for a WebView document.
// The reader sends offsets measured with the same text-node and line-break rules as quoteSource.js.
const quoteNodeText=node=>node.nodeType===3?node.nodeValue:node.nodeName==='BR'?'\\n':Array.from(node.childNodes,quoteNodeText).join('');
function quoteExcerpt(selection){
  if(selection.rangeCount!==1)return null;
  const range=selection.getRangeAt(0);
  const locate=(node,offset)=>{
    const element=node.nodeType===1?node:node.parentElement;
    const block=element?.closest('[data-quote-block]');
    if(!block||!article.contains(block))return null;
    const before=document.createRange();before.selectNodeContents(block);before.setEnd(node,offset);
    return {block,point:{index:Number(block.dataset.quoteIndex),blockId:block.dataset.quoteBlock,
      paragraphId:block.dataset.quoteParagraph,offset:quoteNodeText(before.cloneContents()).length}};
  };
  const first=locate(range.startContainer,range.startOffset),last=locate(range.endContainer,range.endOffset);
  if(!first||!last)return null;
  const blocks=Array.from(article.querySelectorAll('[data-quote-block]'));
  const start=blocks.indexOf(first.block),end=blocks.indexOf(last.block);
  const text=blocks.slice(start,end+1).map((block,index)=>{
    const raw=quoteNodeText(block);
    return raw.slice(index===0?first.point.offset:0,index===end-start?last.point.offset:raw.length);
  }).join('\\n').normalize('NFC').replace(/\\s+/gu,' ').trim();
  return text?{text,start:first.point,end:last.point}:null;
}
document.addEventListener('selectionchange',()=>{
  const s=getSelection();const selection=s&&!s.isCollapsed&&article.contains(s.anchorNode)&&article.contains(s.focusNode)?s.toString():'';
  const excerpt=selection?quoteExcerpt(s):null;
  const serialized=JSON.stringify([selection,excerpt]);if(serialized===lastSelection)return;lastSelection=serialized;send({selection,excerpt});
});
window.readerClearSelection=()=>getSelection()?.removeAllRanges();
let lastSent=0;addEventListener('scroll',()=>{if(!ready||restoring||frame)return;frame=requestAnimationFrame(()=>{frame=0;const y=scrollY;const direction=y-lastY;if(restoring||!direction)return;pendingScroll=true;lastY=y;saved=capture();if(Date.now()-lastSent>180){lastSent=Date.now();send({position:saved,direction})}})},{passive:true});
addEventListener('scrollend',()=>{if(ready&&!restoring&&pendingScroll){pendingScroll=false;saved=capture();send({position:saved,direction:0})}});
let resizeFrame;new ResizeObserver(()=>{if(!ready||restoring)return;cancelAnimationFrame(resizeFrame);const anchor=saved;layoutCache=null;resizeFrame=requestAnimationFrame(()=>restore(anchor))}).observe(article);
addEventListener('resize',()=>{layoutCache=null;if(ready)restore(saved)});
Promise.resolve(document.fonts.ready).then(()=>requestAnimationFrame(()=>{restore(saved);requestAnimationFrame(()=>{ready=true;send({ready:true})})}));
})();</script></body></html>`;
}
