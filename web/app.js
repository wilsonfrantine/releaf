/* pydf: all PDF data stays in this tab. PDF.js reads/renders; pdf-lib copies pages. */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
const clamp = (n, lo, hi) => Math.max(lo, Math.min(n, hi));
const { PDFDocument } = PDFLib;
const S = { book:null, mode:"extract", cuts:new Set(), names:new Map(), pages:new Set(), join:[], outline:[], outputNameTouched:false, showingSource:false };
let awaitingEnd = false, rangeAnchor = null, dragging = false, moved = false, dragFrom = 0, toastTimer;
const fmtSize = b => { const u=["B","KB","MB","GB"]; let i=0,n=b; while(n>=1024&&i<3){n/=1024;i++;} return `${i&&n<10?n.toFixed(1):Math.round(n)} ${u[i]}`; };
function toast(msg){const t=$("toast");t.textContent=msg;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,5500);}
function cleanName(s,fallback="documento"){return (s||"").replace(/[<>:"/\\|?*\x00-\x1f]/g,"").replace(/\s+/g," ").trim().replace(/[. ]+$/g,"").slice(0,100)||fallback;}
function pdfFilename(name,fallback="documento"){const cleaned=cleanName(name,fallback);return /\.pdf$/i.test(cleaned)?cleaned:`${cleaned}.pdf`;}
function fileStem(name){return name.replace(/\.pdf$/i,"");}
function progress(done,total,label){$("progress").hidden=false;$("progressFill").style.width=`${total?done/total*100:0}%`;$("progressLabel").textContent=label||`${done} / ${total}`;}
function finishProgress(){ $("progress").hidden=true; }

const drop=$("drop"), picker=$("fileInput");
const LARGE_FILE_BYTES=700*1024*1024;
let resolveLargeWarning=null;
picker.multiple=S.mode==="join";
picker.onchange=()=>{const files=[...picker.files];picker.value="";handleSelectedFiles(files);};
["dragenter","dragover"].forEach(t=>drop.addEventListener(t,e=>{e.preventDefault();drop.classList.add("hot");}));
["dragleave","drop"].forEach(t=>drop.addEventListener(t,()=>drop.classList.remove("hot")));
drop.addEventListener("drop",e=>{e.preventDefault();const files=[...e.dataTransfer.files].filter(f=>f.name.toLowerCase().endsWith(".pdf"));if(!files.length)return toast("Escolha um arquivo PDF.");handleSelectedFiles(files);});
async function handleSelectedFiles(files){if(!files.length)return;if(S.mode==="join"){for(const file of files)await queueFile(file);return;}await loadFile(files[0]);if(files.length>1)toast(`Abri ${files[0].name}. Para juntar arquivos, escolha Juntar.`);}
function confirmLargeFile(file){if(file.size<LARGE_FILE_BYTES)return Promise.resolve(true);if(resolveLargeWarning)resolveLargeWarning(false);$("largeFileName").textContent=file.name;$("largeFileSize").textContent=fmtSize(file.size);$("largeWarning").hidden=false;return new Promise(resolve=>{resolveLargeWarning=resolve;});}
function decideLargeFile(proceed){const resolve=resolveLargeWarning;resolveLargeWarning=null;$("largeWarning").hidden=true;resolve?.(proceed);}
$("continueLarge").onclick=()=>decideLargeFile(true);
$("cancelLarge").onclick=()=>decideLargeFile(false);
async function parseFile(file){if(!file.name.toLowerCase().endsWith(".pdf"))throw Error(`${file.name} não é um PDF.`);const bytes=await file.arrayBuffer();const task=pdfjsLib.getDocument({data:bytes.slice(0)});const pdf=await task.promise;return {file,bytes,pdf,name:file.name,pages:pdf.numPages,toc:[]};}
async function loadFile(file){if(!await confirmLargeFile(file))return false;try{toast("Abrindo PDF localmente…");const book=await parseFile(file);book.toc=await readOutline(book);mountBook(book);$("toast").hidden=true;return true;}catch(e){toast(`Não foi possível abrir o PDF: ${e.message}`);return false;}}
async function queueFile(file){if(!await confirmLargeFile(file))return false;try{const b=await parseFile(file);if(S.join.some(x=>x.name===b.name&&x.file.size===b.file.size)){toast(`${b.name} já está na lista.`);return false;}S.join.push(b);S.showingSource=false;paintJoin();syncChrome();setMode("join");return true;}catch(e){toast(e.message);return false;}}
async function readOutline(book){const outline=await book.pdf.getOutline().catch(()=>null);const rows=[];async function walk(items,level){for(const item of items||[]){let page=1;try{let dest=typeof item.dest==="string"?await book.pdf.getDestination(item.dest):item.dest;if(dest){const ref=dest[0],idx=await book.pdf.getPageIndex(ref);page=idx+1;}}catch{}rows.push({level,title:item.title||"Sem título",page});await walk(item.items,level+1);}}await walk(outline,1);return rows;}
function mountBook(book){S.book=book;S.showingSource=false;if(S.mode==="chapters"&&!book.toc.length)S.mode="ranges";S.cuts.clear();S.names.clear();S.pages.clear();rangeAnchor=null;S.outputNameTouched=false;$("results").hidden=true;$("editor").hidden=false;$("workspaceHead").hidden=false;book.pdf.getMetadata().then(m=>$("bookName").textContent=(m.info.Title||"").trim()||book.name).catch(()=>$("bookName").textContent=book.name);
  $("bookPath").textContent=`${book.file.name} · ${fmtSize(book.file.size)} · arquivo local`;
  $("statPages").textContent=book.pages.toLocaleString();$("statSize").textContent=fmtSize(book.file.size);$("statToc").textContent=book.toc.length||"nenhum";S.outline=book.toc;
  $("workspace").hidden=false;$("bookBar").hidden=false;buildStrip();fillLevels();syncChrome();setMode(S.mode==="join"?"extract":S.mode);$("workspace").scrollIntoView({behavior:"smooth",block:"start"});}
function showLanding(){$("results").hidden=true;$("editor").hidden=false;$("workspaceHead").hidden=false;S.showingSource=true;syncChrome();$("source").scrollIntoView({behavior:"smooth",block:"start"});}
function showWorkspace(){$("workspaceHead").hidden=false;S.showingSource=false;$("results").hidden=true;$("editor").hidden=false;syncChrome();$("workspace").scrollIntoView({behavior:"smooth",block:"start"});}
$("changeSource").onclick=showLanding;
$("backToWork").onclick=showWorkspace;
function startNewTask(){S.join=[];paintJoin();showLanding();}
$("resultNewTask").onclick=startNewTask;
$("returnToEditor").onclick=()=>{$("results").hidden=true;$("workspaceHead").hidden=false;$("editor").hidden=false;$("workspace").scrollIntoView({behavior:"smooth",block:"start"});};
function syncChrome(){const hasWork=!!(S.book||S.join.length);$("workspace").hidden=!hasWork||S.showingSource;$("source").hidden=hasWork&&!S.showingSource;$("bookBar").hidden=!S.book;$("sourceTitle").textContent=hasWork?"Trocar tarefa ou arquivo":"O que você quer fazer?";$("backToWork").hidden=!hasWork||!S.showingSource;document.querySelectorAll(".mode").forEach(b=>b.disabled=!S.book&&b.dataset.mode!=="join");}

const seen=new IntersectionObserver(entries=>{for(const e of entries){if(!e.isIntersecting)continue;const holder=e.target;seen.unobserve(holder);renderThumb(+holder.dataset.page,holder);}}, {rootMargin:"400px 800px"});
async function renderThumb(pageNo,holder){if(!S.book)return;try{const page=await S.book.pdf.getPage(pageNo),viewport=page.getViewport({scale:200/page.getViewport({scale:1}).width}),canvas=document.createElement("canvas"),ctx=canvas.getContext("2d");canvas.width=viewport.width;canvas.height=viewport.height;await page.render({canvasContext:ctx,viewport}).promise;const img=new Image();img.alt=`Página ${pageNo}`;img.draggable=false;img.src=canvas.toDataURL("image/jpeg",.72);img.onload=()=>holder.querySelector(".ph")?.replaceWith(img);}catch{}}
function buildStrip(){const strip=$("strip");strip.replaceChildren();syncZoom();const frag=document.createDocumentFragment();for(let p=1;p<=S.book.pages;p++){if(p>1){const g=el("button","gutter");g.type="button";g.dataset.cut=p;g.title=`Cortar antes da página ${p}`;g.setAttribute("aria-label",g.title);g.onclick=()=>toggleCut(p);frag.appendChild(g);}const leaf=el("div","leaf");leaf.dataset.page=p;const check=el("button","page-check","✓");check.type="button";check.setAttribute("role","checkbox");check.setAttribute("aria-checked","false");check.setAttribute("aria-label",`Selecionar página ${p}`);leaf.append(check,el("div","ph"),el("span","folio",p));frag.appendChild(leaf);seen.observe(leaf);}strip.appendChild(frag);paintSelStrip();requestAnimationFrame(updateStripScroll);}
function scrollToPage(p){const leaf=$("strip").querySelector(`.leaf[data-page="${p}"]`);if(leaf)$("strip").scrollLeft=leaf.offsetLeft-$("strip").clientWidth/3;}
function updateStripScroll(){const strip=$("strip"),wrap=$("stripWrap");const hasMore=strip.scrollWidth>strip.clientWidth+4,atEnd=strip.scrollLeft+strip.clientWidth>=strip.scrollWidth-4;wrap.style.setProperty("--strip-top",`${strip.offsetTop}px`);wrap.classList.toggle("has-more",hasMore);wrap.classList.toggle("at-end",atEnd);$("stripHintMore").hidden=!hasMore||atEnd;}
function syncZoom(){const value=+$("zoom").value;$("strip").style.setProperty("--w",`${value}px`);$("zoomValue").value=`${value} px`;$("zoomValue").textContent=`${value} px`;requestAnimationFrame(updateStripScroll);}
$("zoom").oninput=syncZoom;
$("zoomOut").onclick=()=>{$("zoom").value=clamp(+$("zoom").value-10,70,240);syncZoom();};
$("zoomIn").onclick=()=>{$("zoom").value=clamp(+$("zoom").value+10,70,240);syncZoom();};
$("strip").addEventListener("scroll",updateStripScroll,{passive:true});
window.addEventListener("resize",updateStripScroll);
function leafPage(target){const leaf=target.closest?.(".leaf");return leaf?+leaf.dataset.page:null;}
$("strip").addEventListener("click",e=>{const check=e.target.closest(".page-check");if(!check||S.mode!=="extract")return;const page=leafPage(check);if(S.pages.has(page))S.pages.delete(page);else S.pages.add(page);rangeAnchor=null;awaitingEnd=false;paintExtract();});
$("strip").addEventListener("pointerdown",e=>{if(S.mode!=="extract"||e.target.closest(".page-check"))return;const p=leafPage(e.target);if(p==null)return;if(awaitingEnd||e.shiftKey){const start=rangeAnchor??p;S.pages.clear();for(let n=Math.min(start,p);n<=Math.max(start,p);n++)S.pages.add(n);awaitingEnd=false;}else{rangeAnchor=p;S.pages.clear();S.pages.add(p);}dragging=true;moved=false;paintExtract();});
$("strip").addEventListener("pointerover",e=>{if(!dragging)return;const p=leafPage(e.target);if(p==null||p===rangeAnchor)return;S.pages.clear();for(let n=Math.min(rangeAnchor,p);n<=Math.max(rangeAnchor,p);n++)S.pages.add(n);moved=true;requestAnimationFrame(paintExtract);});
window.addEventListener("pointerup",()=>{if(!dragging)return;dragging=false;if(!moved&&S.pages.size===1)awaitingEnd=true;paintExtract();});
function toggleCut(p){if(S.mode==="extract")return;S.cuts.has(p)?S.cuts.delete(p):S.cuts.add(p);paint();}
$("applyEvery").onclick=()=>{const n=clamp(parseInt($("everyN").value,10)||1,1,S.book.pages);S.cuts.clear();S.names.clear();for(let p=1+n;p<=S.book.pages;p+=n)S.cuts.add(p);paint();};
$("clearCuts").onclick=()=>{S.cuts.clear();S.names.clear();paint();};
function segments(){if(!S.book)return[];const starts=[1,...[...S.cuts].filter(p=>p>1&&p<=S.book.pages)].sort((a,b)=>a-b);return starts.map((start,i)=>({start,end:i+1<starts.length?starts[i+1]-1:S.book.pages,name:S.names.get(start)||""}));}
function selectedPages(){return [...S.pages].sort((a,b)=>a-b);}
function selRange(){const pages=selectedPages();if(!pages.length)return null;for(let i=1;i<pages.length;i++)if(pages[i]!==pages[i-1]+1)return null;return{start:pages[0],end:pages.at(-1)};}
function paint(){if(S.mode==="extract")return paintExtract();paintStrip();paintSegments();paintAction();}
function paintStrip(){const strip=$("strip"),segs=segments();strip.classList.toggle("picking",S.mode==="extract");strip.classList.toggle("cutting",["ranges","chapters"].includes(S.mode));const starts=new Map(segs.map((s,i)=>[s.start,i]));let idx=0;for(const n of strip.children){if(n.classList.contains("gutter")){n.classList.toggle("cut",S.cuts.has(+n.dataset.cut));n.classList.toggle("tape-b",idx%2===1);continue;}const p=+n.dataset.page,tag=n.querySelector(".tag");if(starts.has(p)){idx=starts.get(p);n.classList.add("first");if(tag)tag.textContent=`PARTE ${idx+1}`;else n.appendChild(el("span","tag",`PARTE ${idx+1}`));}else{n.classList.remove("first");tag?.remove();}n.classList.toggle("tape-b",idx%2===1);}}
function paintSelStrip(){const strip=$("strip"),pages=S.pages,ordered=selectedPages(),first=ordered[0],last=ordered.at(-1);strip.classList.add("picking");strip.classList.remove("cutting");for(const n of strip.children){if(n.classList.contains("gutter"))continue;const p=+n.dataset.page,inside=pages.has(p),check=n.querySelector(".page-check");n.classList.toggle("in-sel",inside);n.classList.toggle("sel-a",inside&&p===first);n.classList.toggle("sel-b",inside&&p===last);n.classList.toggle("sel-edge",inside&&(p===first||p===last));if(check)check.setAttribute("aria-checked",String(inside));}}
function paintSegments(){const list=$("segments"),segs=segments();list.replaceChildren();$("segCount").textContent=segs.length;$("segHint").textContent=S.cuts.size?"Os nomes definem os arquivos baixados. Edite o intervalo para mover os cortes.":"Ainda sem cortes: o PDF inteiro será uma única parte.";segs.forEach((s,i)=>{const li=el("li");li.append(el("span","seg-no",String(i+1).padStart(2,"0")));const name=el("input","seg-name");name.value=s.name;name.placeholder="Parte sem título";name.oninput=()=>S.names.set(s.start,name.value);li.append(name);const range=el("div","seg-range"),from=el("input"),to=el("input");for(const [x,val] of [[from,s.start],[to,s.end]]){x.type="number";x.value=val;x.min=1;x.max=S.book.pages;}from.disabled=i===0;to.disabled=i===segs.length-1;from.onchange=()=>moveCut(s.start,+from.value);to.onchange=()=>moveCut(segs[i+1].start,+to.value+1);range.append(from,el("span",null,"–"),to);li.append(range,el("span","seg-pages",`${s.end-s.start+1} págs.`));if(i){const x=el("button","seg-drop","✕");x.type="button";x.onclick=()=>{S.cuts.delete(s.start);S.names.delete(s.start);paint();};li.append(x);}list.append(li);});}
function moveCut(oldP,newP){newP=clamp(newP,2,S.book.pages);if(oldP===newP)return paint();const name=S.names.get(oldP);S.cuts.delete(oldP);S.names.delete(oldP);S.cuts.add(newP);if(name)S.names.set(newP,name);paint();}
function paintExtract(){const r=selRange(),pages=selectedPages();paintSelStrip();$("selFrom").value=r?r.start:"";$("selTo").value=r?r.end:"";$("selCount").textContent=pages.length.toLocaleString();$("selLabel").textContent=pages.length===1?"página selecionada":"páginas selecionadas";$("clearSel").disabled=!pages.length;$("extractHint").textContent=awaitingEnd?"Agora escolha a página final.":pages.length?"Arraste ou clique no início e no fim. Use ✓ para páginas soltas; informe intervalos abaixo.":"Clique no início e no fim, arraste pelas miniaturas ou informe o intervalo abaixo.";if(!S.outputNameTouched&&S.book)$("outDir").value=`${fileStem(S.book.name)}_extraido.pdf`;paintToc();paintAction();}
function setSelection(a,b){S.pages.clear();for(let p=Math.min(a,b);p<=Math.max(a,b);p++)S.pages.add(p);rangeAnchor=null;awaitingEnd=false;paintExtract();scrollToPage(a);}
function readSel(){if(!S.book)return;let a=parseInt($("selFrom").value,10),b=parseInt($("selTo").value,10);if(Number.isNaN(a)&&Number.isNaN(b)){S.pages.clear();rangeAnchor=null;awaitingEnd=false;paintExtract();return;}if(Number.isNaN(a))a=b;if(Number.isNaN(b))b=a;setSelection(clamp(a,1,S.book.pages),clamp(b,1,S.book.pages));}
$("selFrom").onchange=readSel;$("selTo").onchange=readSel;$("clearSel").onclick=()=>{S.pages.clear();rangeAnchor=null;awaitingEnd=false;paintExtract();};$("outDir").oninput=()=>S.outputNameTouched=true;
function fillLevels(){const sel=$("tocLevel");sel.replaceChildren();[...new Set(S.outline.map(e=>e.level))].sort((a,b)=>a-b).forEach(n=>sel.append(new Option(`${n}`,n)));}
function entryRange(i){const e=S.outline[i];let end=S.book.pages;for(let j=i+1;j<S.outline.length;j++){if(S.outline[j].level<=e.level){end=Math.max(e.page,S.outline[j].page-1);break;}}return{start:e.page,end};}
function paintToc(){const list=$("toc"),picking=S.mode==="extract";list.replaceChildren();$("bookmarkSummary").textContent=S.outline.length?`Marcadores do PDF (${S.outline.length})`:"Marcadores do PDF";$("tocHint").textContent=picking?"Selecione um capítulo para incluir suas páginas na extração.":"Os títulos dos capítulos serão usados nos nomes das partes.";$("tocLevel").parentElement.hidden=picking;$("applyChapters").hidden=picking;if(!S.book||!S.outline.length){list.appendChild(el("li","empty-row","Este PDF não tem marcadores. Selecione as páginas na faixa."));return;}const level=+$("tocLevel").value||1,r=selRange();S.outline.forEach((entry,i)=>{const li=el("li");li.dataset.cut=!picking&&entry.level===level?"1":"0";const range=entryRange(i);if(picking&&r&&r.start===range.start&&r.end===range.end)li.dataset.sel="1";const b=el("button");b.type="button";b.append(el("span","tp",`p. ${entry.page}`));const title=el("span","tt",entry.title);title.style.paddingLeft=`${(entry.level-1)*14}px`;b.append(title);if(picking)b.append(el("span","sz",`${range.end-range.start+1} págs.`));b.onclick=()=>picking?setSelection(range.start,range.end,entry.title):scrollToPage(entry.page);li.append(b);list.append(li);});}
function applyChapters(){if(!S.book)return;const level=+$("tocLevel").value||1,entries=S.outline.filter(e=>e.level===level);if(!entries.length)return toast("Não há marcadores neste nível.");S.cuts.clear();S.names.clear();if(entries[0].page>1)S.names.set(1,"Elementos iniciais");entries.forEach((e,i)=>{if(e.page>1)S.cuts.add(e.page);S.names.set(e.page,e.title);});paint();}
$("tocLevel").onchange=()=>{paintToc();applyChapters();};$("applyChapters").onclick=applyChapters;

function addCurrent(){if(!S.book)return toast("Abra um PDF primeiro.");if(!S.join.includes(S.book))S.join.push(S.book);setMode("join");paintJoin();syncChrome();}
$("addCurrent").onclick=addCurrent;
function paintJoin(){const list=$("joinList");list.replaceChildren();$("joinCount").textContent=S.join.length;if(!S.join.length)list.appendChild(el("li","empty-row","Selecione PDFs ou adicione o arquivo aberto."));S.join.forEach((f,i)=>{const li=el("li");li.draggable=true;li.append(el("span","join-grip","⠿"),el("span","seg-no",String(i+1).padStart(2,"0")));const box=el("div","join-name");box.append(el("div",null,f.name),el("div","join-path",`${f.pages} páginas · ${fmtSize(f.file.size)}`));li.append(box);const x=el("button","seg-drop","✕");x.type="button";x.onclick=()=>{S.join.splice(i,1);paintJoin();syncChrome();};li.append(x);li.ondragstart=()=>{dragFrom=i;li.classList.add("dragging");};li.ondragend=()=>li.classList.remove("dragging");li.ondragover=e=>e.preventDefault();li.ondrop=e=>{e.preventDefault();S.join.splice(i,0,S.join.splice(dragFrom,1)[0]);paintJoin();};list.append(li);});paintAction();}
const CUTTING=m=>m==="ranges"||m==="chapters";
function setMode(mode){S.mode=mode;picker.multiple=mode==="join";S.outputNameTouched=false;const tabMode=mode==="chapters"?"ranges":mode;document.querySelectorAll(".task-choice").forEach(b=>{const active=b.dataset.task===tabMode;b.classList.toggle("selected",active);b.setAttribute("aria-pressed",String(active));});$("dropTitle").textContent=mode==="join"?"Arraste PDFs ou toque para escolher arquivos":"Arraste um PDF ou toque para escolher";$("dropSub").textContent=mode==="join"?"Selecione vários PDFs para juntar.":"O arquivo permanece neste dispositivo.";document.querySelectorAll(".mode").forEach(b=>{const active=b.dataset.mode===tabMode;b.classList.toggle("on",active);b.setAttribute("aria-selected",String(active));});$("taskHeading").textContent=mode==="join"?"Juntar PDFs":mode==="extract"?"Extrair páginas":"Dividir PDF";$("stripWrap").hidden=mode==="join"||!S.book;$("paneExtract").hidden=mode!=="extract";$("paneChapters").hidden=mode!=="chapters"&&mode!=="extract";$("bookmarkDetails").open=mode==="chapters";$("paneSegments").hidden=!CUTTING(mode);$("partsDetails").open=CUTTING(mode);$("paneJoin").hidden=mode!=="join";$("addCurrent").hidden=!S.book;$("cutTools").hidden=!CUTTING(mode)||mode==="chapters";$("splitMethods").hidden=!CUTTING(mode);$("manualMethod").classList.toggle("selected",mode==="ranges");$("chapterMethod").classList.toggle("selected",mode==="chapters");$("chapterMethod").disabled=!S.outline.length;$("templateOptions").hidden=!CUTTING(mode);$("outputNameField").hidden=CUTTING(mode);$("stripTitle").textContent=mode==="extract"?"Páginas":"Marque os cortes";$("stripHint").textContent=mode==="extract"?"":"Toque entre páginas para adicionar ou remover um corte.";$("outDir").value=mode==="join"?"arquivos-juntos.pdf":"";if(mode==="chapters"&&S.book)applyChapters();paint();paintToc();paintJoin();paintAction();}

document.querySelectorAll(".task-choice").forEach(b=>b.onclick=()=>setMode(b.dataset.task));
$("manualMethod").onclick=()=>setMode("ranges");
$("chapterMethod").onclick=()=>{if(S.outline.length)setMode("chapters");else toast("Este PDF não tem marcadores.");};
document.querySelectorAll(".mode").forEach(b=>b.onclick=()=>setMode(b.dataset.mode));
function paintAction(){const run=$("run");if(S.mode==="join"){run.textContent=`Juntar ${S.join.length} arquivos`;run.disabled=S.join.length<2;return;}if(S.mode==="extract"){const count=S.pages.size;run.textContent=count?`Extrair ${count.toLocaleString()} ${count===1?"página":"páginas"}`:"Extrair páginas";run.disabled=!count;return;}const n=segments().length;run.textContent=`Dividir em ${n} arquivo${n===1?"":"s"}`;run.disabled=!S.book||!n;}
for(const b of document.querySelectorAll(".mode"))b.onclick=()=>setMode(b.dataset.mode);
function setProgressButton(disabled){$("run").disabled=disabled;}
function download(bytes,name){const blob=new Blob([bytes],{type:"application/pdf"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),60000);}
function fillTemplate(template,seg,index,total){const pad=String(index).padStart(Math.max(2,String(total).length),"0");return template.replace(/\{(stem|index|name|start|end|pages)\}/g,(_,k)=>({stem:fileStem(S.book.name),index:pad,name:seg.name,start:seg.start,end:seg.end,pages:seg.end-seg.start+1}[k]));}
function addOutlines(doc,entries){if(!entries.length)return;const c=doc.context,{PDFName,PDFString}=PDFLib,root=c.obj({Type:"Outlines"}),rootRef=c.register(root),nodes=[];for(const entry of entries){const page=Math.max(1,Math.min(entry.page,doc.getPageCount()));const dict=c.obj({Title:PDFString.of(entry.title||"Sem título"),Parent:rootRef,Dest:c.obj([doc.getPage(page-1).ref,PDFName.of("Fit")])});nodes.push({entry,dict,ref:c.register(dict)});}root.set(PDFName.of("First"),nodes[0].ref);root.set(PDFName.of("Last"),nodes[nodes.length-1].ref);root.set(PDFName.of("Count"),c.obj(nodes.length));nodes.forEach((node,i)=>{if(i)node.dict.set(PDFName.of("Prev"),nodes[i-1].ref);if(i+1<nodes.length)node.dict.set(PDFName.of("Next"),nodes[i+1].ref);});doc.catalog.set(PDFName.of("Outlines"),rootRef);}
async function makePart(source,from,to,name){const out=await PDFDocument.create(),indices=Array.from({length:to-from+1},(_,i)=>from-1+i),copied=await out.copyPages(source,indices);copied.forEach(p=>out.addPage(p));const toc=S.outline.filter(e=>e.page>=from&&e.page<=to).map(e=>({level:e.level,title:e.title,page:e.page-from+1}));addOutlines(out,toc);return {bytes:await out.save(),name,pages:copied.length};}
async function makeExtract(source,pages,name){
  const out=await PDFDocument.create();
  const copied=await out.copyPages(source,pages.map(page=>page-1));
  copied.forEach(page=>out.addPage(page));
  const positions=new Map(pages.map((page,index)=>[page,index+1]));
  const toc=S.outline.filter(entry=>positions.has(entry.page)).map(entry=>({level:entry.level,title:entry.title,page:positions.get(entry.page)}));
  addOutlines(out,toc);
  return {bytes:await out.save(),name,pages:copied.length};
}
async function runWork(){
  setProgressButton(true);$("results").hidden=true;const outputs=[];
  try{
    if(S.mode==="join"){
      const out=await PDFDocument.create(),toc=[];let offset=0;
      for(let i=0;i<S.join.length;i++){
        const f=S.join[i],doc=await PDFDocument.load(f.bytes);
        toc.push({level:1,title:fileStem(f.name),page:offset+1});
        for(const entry of f.toc)toc.push({level:entry.level+1,title:entry.title,page:offset+entry.page});
        const pages=await out.copyPages(doc,doc.getPageIndices());pages.forEach(page=>out.addPage(page));offset+=pages.length;
        progress(i+1,S.join.length,`Adicionando ${f.name}`);
      }
      addOutlines(out,toc);outputs.push({bytes:await out.save(),name:pdfFilename($("outDir").value,"arquivos-juntos"),pages:out.getPageCount()});
    }else if(S.mode==="extract"){
      const doc=await PDFDocument.load(S.book.bytes),pages=selectedPages();
      outputs.push(await makeExtract(doc,pages,pdfFilename($("outDir").value,`${fileStem(S.book.name)}_extraido`)));
      progress(1,1,"Preparando PDF extraído");
    }else{
      const doc=await PDFDocument.load(S.book.bytes),parts=segments();
      const list=parts.map((part,index)=>({...part,name:fillTemplate($("template").value||"{stem} — {index} {name}",part,index+1,parts.length)}));
      for(let i=0;i<list.length;i++){
        const part=list[i],name=pdfFilename(part.name,`${fileStem(S.book.name)} pp${part.start}-${part.end}`);
        outputs.push(await makePart(doc,part.start,part.end,name));progress(i+1,list.length,`Preparando ${name}`);
      }
    }
    finishProgress();for(const file of outputs)download(file.bytes,file.name);showResults(outputs);toast(`Pronto: ${outputs.length} PDF${outputs.length===1?"":"s"} para baixar.`);
  }catch(e){finishProgress();toast(`Falha ao processar o PDF: ${e.message}`);}
  finally{paintAction();}
}
$("run").onclick=runWork;
function showResults(files){$("editor").hidden=true;$("workspaceHead").hidden=true;const list=$("resultList");list.replaceChildren();$("results").hidden=false;$("joinOutputs").hidden=!(S.mode!=="extract"&&files.length>1);$("resultsWhere").textContent="O download começou. Você também pode baixar os arquivos novamente abaixo.";files.forEach(f=>{const li=el("li");li.append(el("span","rn",f.name),el("span","rm",`${f.pages} págs. · ${fmtSize(f.bytes.length)}`));const a=el("a",null,"baixar novamente");a.href=URL.createObjectURL(new Blob([f.bytes],{type:"application/pdf"}));a.download=f.name;li.append(a);list.append(li);});$("joinOutputs").onclick=()=>{S.join=files.map(f=>({name:f.name,file:{size:f.bytes.length},bytes:f.bytes,pages:f.pages,toc:[]}));setMode("join");S.showingSource=false;$("workspaceHead").hidden=false;$("editor").hidden=false;$("results").hidden=true;syncChrome();$("workspace").scrollIntoView({behavior:"smooth",block:"start"});};$("results").scrollIntoView({behavior:"smooth",block:"nearest"});}
document.addEventListener("keydown",e=>{if(e.key==="Escape")$("toast").hidden=true;});
paintJoin();syncChrome();setMode("extract");
