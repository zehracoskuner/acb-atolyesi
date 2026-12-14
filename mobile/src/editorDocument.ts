import { paragraphTrackerScript } from '../../shared/chapterParagraphEditor.js';
import { paragraphAttribute, paragraphIdPattern, paragraphTags } from '../../shared/chapterParagraphs.js';
import { proseBlocks, proseGutter, proseSerif, proseSize, proseSpacing, proseTitle, proseWidth } from './proseStyle';
import { appColors, defaultPalette, type AppColors } from './palette';

type EditorPoint = { path: number[]; offset: number };
export type EditorPosition = { scroll: number; start?: number; end?: number; points?: [EditorPoint, EditorPoint] };
export type EditorFormatting = {
  bold: boolean; italic: boolean; underline: boolean; heading: boolean; quote: boolean;
  insertUnorderedList: boolean; insertOrderedList: boolean; alignment: string;
};

// The isolated editor uses the same tag/style whitelist as backend/utils/sanitizeHtml.js.
export function editorDocument(initial: string, scale = 1, title?: string, position?: EditorPosition, colors: AppColors = appColors(defaultPalette, 'light')) {
  const serialized = JSON.stringify(initial).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="tr"><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=5">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline';">
  <style>html{overflow-anchor:none;background:${colors.inputSurface};--accent:${colors.accent};--muted:${colors.textSecondary};--placeholder:${colors.placeholder};--selection:${colors.selectedSurface}}body{margin:0;background:${colors.inputSurface};color:${colors.textPrimary};font-family:${proseSerif};font-size:${proseSize * scale}px;line-height:${proseSpacing};-webkit-text-size-adjust:100%}#editor{outline:none;min-height:65vh;padding:12px ${proseGutter}px 48px;overflow-wrap:anywhere}#title{outline:none;${proseTitle};margin:0;padding:26px ${proseGutter}px 12px;overflow-wrap:anywhere}#title,#editor{max-width:${proseWidth}px;margin-inline:auto;box-sizing:border-box;caret-color:var(--accent)}::selection{background:var(--selection)}${proseBlocks}#editor:empty:before{content:'İlk cümlene yer aç…';color:var(--placeholder);pointer-events:none}body.reading #editor{white-space:pre-wrap;min-height:100vh;padding-bottom:40px}body.reading #editor:empty:before{content:none}body.reading :is(p,div)[style*="justify"]{text-align:left!important}</style></head>
  <body>${title === undefined ? '' : '<header id="title" contenteditable="plaintext-only" role="textbox" aria-label="Bölüm başlığı" spellcheck="true"></header>'}<main id="editor" contenteditable="true" role="textbox" aria-label="Bölüm metni" aria-multiline="true" spellcheck="true"></main><script>
  const post=data=>window.ReactNativeWebView.postMessage(JSON.stringify(data));
  const paragraphs=${title === undefined ? 'null' : paragraphTrackerScript};
  const paragraphAttribute=${JSON.stringify(paragraphAttribute)}, paragraphIdPattern=${paragraphIdPattern}, paragraphTags=new Set(${JSON.stringify(paragraphTags)});
  function cleanHtml(html,keepParagraphIds=!!paragraphs){const template=document.createElement('template');template.innerHTML=html;const root=template.content;
    root.querySelectorAll('script,style,iframe,object,embed,svg,math').forEach(n=>n.remove());
    const tags=new Set(['P','DIV','BR','SPAN','B','STRONG','I','EM','U','S','STRIKE','DEL','H1','H2','H3','UL','OL','LI','BLOCKQUOTE']);
    root.querySelectorAll('*').forEach(n=>{if(!tags.has(n.tagName)){n.replaceWith(...n.childNodes);return}const align=n.style.textAlign,decor=n.style.textDecoration,weight=n.style.fontWeight,italic=n.style.fontStyle,id=n.getAttribute(paragraphAttribute);
      Array.from(n.attributes).forEach(a=>n.removeAttribute(a.name));if(/^(left|right|center|justify)$/.test(align))n.style.textAlign=align;if(/^(underline|line-through|none)$/.test(decor))n.style.textDecoration=decor;if(/^(normal|bold|[1-9]00)$/.test(weight))n.style.fontWeight=weight;if(/^(normal|italic)$/.test(italic))n.style.fontStyle=italic;if(keepParagraphIds&&paragraphTags.has(n.localName)&&paragraphIdPattern.test(id))n.setAttribute(paragraphAttribute,id);});return template.innerHTML}
  function unsupported(html){const t=document.createElement('template');t.innerHTML=html;const safe=document.createElement('template');safe.innerHTML=cleanHtml(html);
    // Compare CSS semantically: browsers normalize whitespace, property order and semicolons.
    [t,safe].forEach(root=>root.content.querySelectorAll('[style]').forEach(n=>{const rules=Array.from(n.style).sort().map(k=>k+':'+n.style.getPropertyValue(k).trim()+(n.style.getPropertyPriority(k)?'!important':'')).join(';');if(rules)n.setAttribute('style',rules);else n.removeAttribute('style')}));return !t.content.isEqualNode(safe.content)}
  const el=document.getElementById('editor'),heading=document.getElementById('title');const original=${serialized};el.innerHTML=cleanHtml(original);paragraphs?.reset(el);let selection=null;let organic=true,composing=false,bodyChanged=false,commandRunning=false;
  const locked=unsupported(original);if(locked){el.contentEditable='false';post({unsupported:true})}
  if(heading)heading.textContent=${JSON.stringify(title || '').replace(/</g, '\\u003c')};
  function emit(){if(composing)return;post({content:locked||!bodyChanged?original:el.innerHTML,title:heading?.textContent,organic});organic=true}
  window.flush=token=>{if(composing){post({flushed:token,error:'Klavye önerisini tamamlayıp tekrar dene.'});return}emit();if(!preview){clearTimeout(positionTimer);reportPosition()}post({flushed:token})};
  function insideEditor(range){return range&&el.contains(range.startContainer)&&el.contains(range.endContainer)}
  function currentRange(){const s=window.getSelection();if(!s||!s.rangeCount)return null;const range=s.getRangeAt(0);return insideEditor(range)?range.cloneRange():null}
  function rememberSelection(){const range=currentRange();if(range)selection=range}
  function blockOfSelection(){
    const range=currentRange(), node=range?.startContainer;
    return (node?.nodeType===Node.ELEMENT_NODE?node:node?.parentElement)?.closest('h1,h2,h3,p,div,li,blockquote');
  }
  let lastFormatting='';
  function reportFormatting(){
    if(!heading||locked||preview||document.activeElement!==el)return;
    const isHeading=/^H[1-3]$/.test(blockOfSelection()?.tagName||'');
    const quote=!!blockOfSelection()?.closest('blockquote');
    const state=name=>document.queryCommandState(name);
    const alignment=['justifyCenter','justifyRight','justifyFull','justifyLeft'].find(state)||'';
    const formatting={bold:state('bold'),italic:state('italic'),underline:state('underline'),heading:isHeading,quote,
      insertUnorderedList:state('insertUnorderedList'),insertOrderedList:state('insertOrderedList'),alignment};
    const next=JSON.stringify(formatting);
    if(next!==lastFormatting){lastFormatting=next;post({formatting})}
  }
  document.addEventListener('selectionchange',()=>{if(document.activeElement===el){rememberSelection();reportFormatting()}});
  function restore(){
    // Read the live selection before focus can change it. selectionchange is
    // asynchronous, so the saved range may still refer to the previous word.
    // Replacing a live caret resets the browser's pending typing formats.
    if(document.activeElement===el&&currentRange())return;
    const target=insideEditor(selection)?selection.cloneRange():null;
    el.focus({preventScroll:true});
    if(target){const s=window.getSelection();s.removeAllRanges();s.addRange(target)}
  }
  function bodyEdited(type){bodyChanged=true;if(!composing)paragraphs?.update(el,type);emit()}
  function moveHistory(type){if(!paragraphs?.moveHistory(el,type))return false;rememberSelection();organic=false;bodyChanged=true;emit();return true}
  function toggleQuote(){
    const range=currentRange();
    if(!range)return;
    const start=range.startContainer;
    const quote=(start.nodeType===Node.ELEMENT_NODE?start:start.parentElement)?.closest('blockquote');
    const insideQuote=quote&&el.contains(quote)&&quote.contains(range.endContainer);
    document.execCommand('formatBlock',false,insideQuote?'p':'blockquote');
    // Pasted/Web-authored quotes may contain paragraphs, for which formatBlock only edits the inner paragraph.
    if(insideQuote&&el.contains(quote))document.execCommand('outdent',false,null);
  }
  window.command=(name,value)=>{
    if(locked||preview||composing)return;
    restore();
    if((name==='undo'||name==='redo')&&moveHistory(name==='undo'?'historyUndo':'historyRedo')){reportFormatting();return}
    const before=el.innerHTML;
    paragraphs?.capture(el,'format');
    commandRunning=true;
    try{
      if(name==='toggleQuote')toggleQuote();
      else if(name==='toggleHeading')document.execCommand('formatBlock',false,/^H[1-3]$/.test(blockOfSelection()?.tagName||'')?'p':'h2');
      else document.execCommand(name,false,value||null);
    }finally{commandRunning=false}
    if(el.innerHTML!==before)bodyEdited('format');
    rememberSelection();
    reportFormatting();
  };
  window.replaceContent=html=>{el.innerHTML=cleanHtml(html);paragraphs?.reset(el);selection=null};
  let findQuery='', findIndex=0, fallbackRange=null;
  function findRanges(query){
    if(!query)return [];
    const groups=[];let pending=[];
    function finish(){if(pending.length)groups.push(pending);pending=[]}
    function scan(node){
      if(node.nodeType===Node.TEXT_NODE){if(node.length)pending.push(node);return}
      const boundary=node!==el&&(paragraphTags.has(node.localName)||node.localName==='br');
      if(boundary)finish();
      for(const child of node.childNodes)scan(child);
      if(boundary)finish();
    }
    scan(el);finish();
    const spans=[];
    for(const nodes of groups){
      const text=nodes.map(node=>node.data).join('');
      const lowerText=text.toLocaleLowerCase('tr-TR'),lowerQuery=query.toLocaleLowerCase('tr-TR');
      const useLower=lowerText.length===text.length&&lowerQuery.length===query.length;
      const haystack=useLower?lowerText:text,needle=useLower?lowerQuery:query;
      let found=0;
      while((found=haystack.indexOf(needle,found))!==-1){
        spans.push({nodes,start:found,end:found+needle.length});found+=needle.length;
      }
    }
    return spans;
  }
  function toRange(match){
    function at(offset,end){for(const node of match.nodes){if(offset<node.length||(end&&offset===node.length))return [node,offset];offset-=node.length}const last=match.nodes.at(-1);return [last,last.length]}
    const range=document.createRange();range.setStart(...at(match.start,false));range.setEnd(...at(match.end,true));return range;
  }
  window.editorFind=function(query,operation,replacement){
    if(locked||preview||composing){post({find:{count:0,index:0,replaced:0,blocked:true}});return}
    const highlights=window.CSS?.highlights;
    highlights?.delete('editor-find');
    const current=getSelection();
    if(fallbackRange&&current?.rangeCount&&current.getRangeAt(0)===fallbackRange)current.removeAllRanges();
    fallbackRange=null;
    if(query!==findQuery){findQuery=query;findIndex=0}
    let matches=findRanges(query),replaced=0;
    if(matches.length){
      findIndex=Math.min(findIndex,matches.length-1);
      if(operation==='next')findIndex=(findIndex+1)%matches.length;
      if(operation==='previous')findIndex=(findIndex+matches.length-1)%matches.length;
      if(operation==='replace'||operation==='replaceAll'){
        const selected=operation==='replaceAll'?matches.slice().reverse():[matches[findIndex]];
        paragraphs?.capture(el,'format');
        for(const match of selected){const range=toRange(match);range.deleteContents();if(replacement)range.insertNode(document.createTextNode(replacement))}
        replaced=selected.length;organic=false;bodyEdited('format');
        matches=findRanges(query);findIndex=Math.min(findIndex,Math.max(0,matches.length-1));
      }
      if(matches.length){
        const range=toRange(matches[findIndex]);
        if(highlights&&window.Highlight)highlights.set('editor-find',new Highlight(range));
        else{current?.removeAllRanges();current?.addRange(range);fallbackRange=range}
        const rect=range.getBoundingClientRect();
        if(rect.top<20||rect.bottom>innerHeight-20)window.scrollBy(0,rect.top-innerHeight/3);
      }
    }
    post({find:{count:matches.length,index:matches.length?findIndex+1:0,replaced}});
  };
  const findStyle=document.createElement('style');findStyle.textContent='::highlight(editor-find){background-color:#f3ca64;color:#222}';document.head.append(findStyle);
  el.addEventListener('beforeinput',e=>{if(!commandRunning){
    if(e.cancelable&&['historyUndo','historyRedo'].includes(e.inputType)&&moveHistory(e.inputType)){e.preventDefault();return}
    organic=!['insertFromPaste','insertFromDrop'].includes(e.inputType);paragraphs?.capture(el,e.inputType)}});
  [el,heading].filter(Boolean).forEach(n=>{n.addEventListener('compositionstart',()=>composing=true);n.addEventListener('compositionend',()=>{composing=false;if(n===el&&bodyChanged)paragraphs?.update(el,'insertCompositionText');emit()})});
  [el,heading].filter(Boolean).forEach(n=>n.addEventListener('focus',()=>post({focused:true})));
  if(heading){heading.addEventListener('input',emit);heading.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();el.focus()}})}
  el.addEventListener('input',e=>{if(!commandRunning){bodyEdited(e.inputType);reportFormatting()}});el.addEventListener('blur',()=>{rememberSelection();post({blur:true})});
  el.addEventListener('cut',e=>{if(!locked)paragraphs?.copyForMove(el,e)});
  el.addEventListener('paste',e=>{e.preventDefault();organic=false;const data=e.clipboardData;const html=data.getData('text/html');
    if(paragraphs?.pasteForMove(el,data)){bodyChanged=true;emit();return}
    if(html&&unsupported(html)){post({pasteBlocked:true});return}
    paragraphs?.capture(el,'insertFromPaste');const before=el.innerHTML;commandRunning=true;
    try{document.execCommand(html?'insertHTML':'insertText',false,html?cleanHtml(html,false):data.getData('text/plain'))}finally{commandRunning=false}
    if(el.innerHTML!==before)bodyEdited('insertFromPaste');});
  el.addEventListener('drop',e=>e.preventDefault());
  function caretVisible(){if(composing||document.activeElement!==el)return;const r=currentRange();if(!r||!r.collapsed)return;const rect=r.getBoundingClientRect();const top=window.visualViewport?.offsetTop||0,bottom=top+(window.visualViewport?.height||innerHeight);if(rect.bottom>bottom-24)window.scrollBy(0,rect.bottom-bottom+32);else if(rect.top<top)window.scrollBy(0,rect.top-top-24)}
  window.visualViewport?.addEventListener('resize',()=>requestAnimationFrame(caretVisible));
  window.addEventListener('resize',()=>requestAnimationFrame(caretVisible));
  el.addEventListener('input',()=>requestAnimationFrame(caretVisible));
  let positionTimer,preview=null;
  function textOffset(node,offset){const pre=document.createRange();pre.selectNodeContents(el);pre.setEnd(node,offset);return pre.toString().length}
  function point(node,offset){const path=[];while(node!==el){const parent=node.parentNode;path.unshift(Array.prototype.indexOf.call(parent.childNodes,node));node=parent}return {path,offset}}
  function reportPosition(){if(preview)return;const r=currentRange()||selection;const position={scroll:scrollY};if(insideEditor(r)){position.start=textOffset(r.startContainer,r.startOffset);position.end=textOffset(r.endContainer,r.endOffset);position.points=[point(r.startContainer,r.startOffset),point(r.endContainer,r.endOffset)]}post({position})}
  function savePosition(){if(preview)return;clearTimeout(positionTimer);positionTimer=setTimeout(reportPosition,180)}
  document.addEventListener('selectionchange',savePosition);window.addEventListener('scroll',savePosition);
  function restorePoint(saved,expected){let node=el;for(const index of saved.path){node=node?.childNodes[index]}if(!node||saved.offset>(node.nodeType===Node.TEXT_NODE?node.length:node.childNodes.length)||textOffset(node,saved.offset)!==expected)return null;return [node,saved.offset]}
  function pointAt(offset){const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);let node;while(node=walker.nextNode()){if(offset<=node.length)return [node,offset];offset-=node.length}return [el,el.childNodes.length]}
  const position=${JSON.stringify(position || null)};if(position)requestAnimationFrame(()=>{if(position.start!==undefined){const end=position.end??position.start;const startPoint=position.points&&restorePoint(position.points[0],position.start);const endPoint=position.points&&restorePoint(position.points[1],end);selection=document.createRange();selection.setStart(...(startPoint||pointAt(position.start)));selection.setEnd(...(endPoint||pointAt(end)))}window.scrollTo(0,position.scroll||0)});
  window.editorPreview=(enabled,resumeTyping)=>{
    if(enabled===!!preview)return;
    if(enabled){
      const active=document.activeElement;
      const range=active===el?currentRange()||selection:selection;
      const node=range?.startContainer;
      const paragraph=(node?.nodeType===Node.ELEMENT_NODE?node:node?.parentElement)?.closest('p,div,h1,h2,h3,li,blockquote,ul,ol');
      const anchor=active!==heading&&paragraph!==el&&el.contains(paragraph)?paragraph:null;
      const live=getSelection();const titleRange=active===heading&&live?.rangeCount&&heading.contains(live.getRangeAt(0).commonAncestorContainer)?live.getRangeAt(0).cloneRange():null;
      preview={range:insideEditor(range)?range.cloneRange():null,titleRange,scroll:scrollY,heading:active===heading};
      clearTimeout(positionTimer);active?.blur();getSelection()?.removeAllRanges();
      el.contentEditable='false';el.removeAttribute('role');el.removeAttribute('aria-multiline');el.removeAttribute('aria-label');
      if(heading){heading.contentEditable='false';heading.setAttribute('role','heading');heading.setAttribute('aria-level','1');heading.removeAttribute('aria-label')}
      document.body.classList.add('reading');
      requestAnimationFrame(()=>{if(preview){if(anchor)anchor.scrollIntoView({block:'start'});else scrollTo(0,preview.scroll)}});
      return;
    }
    const saved=preview;
    document.body.classList.remove('reading');el.contentEditable=String(!locked);el.setAttribute('role','textbox');el.setAttribute('aria-multiline','true');el.setAttribute('aria-label','Bölüm metni');
    if(heading){heading.contentEditable='plaintext-only';heading.setAttribute('role','textbox');heading.removeAttribute('aria-level');heading.setAttribute('aria-label','Bölüm başlığı')}
    selection=saved.range;
    if(resumeTyping)(saved.heading?heading:el)?.focus({preventScroll:true});
    const current=getSelection(),range=saved.heading?saved.titleRange:selection;current?.removeAllRanges();if(range)current?.addRange(range);
    scrollTo(0,saved.scroll);preview=null;requestAnimationFrame(caretVisible);
  };
  </script></body></html>`;
}
