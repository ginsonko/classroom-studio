const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {pathToFileURL}=require('node:url');
const {within,atomicJSON,readJSON,fixPath}=require('./core.cjs');
const {runProcess}=require('./recording.cjs');
const pptSteps=require('./pptSteps.cjs');
const STEPS_V=1;
const EXT={'.pdf':'pdf','.zml':'pdf','.ppt':'slides','.pptx':'slides','.doc':'word','.docx':'word','.rtf':'word','.md':'word','.markdown':'word','.png':'image','.jpg':'image','.jpeg':'image','.webp':'image','.bmp':'image','.gif':'image','.svg':'image','.html':'html','.htm':'html','.mp4':'video','.webm':'video','.m4v':'video','.mov':'video','.wmv':'video','.avi':'video','.asf':'video','.mpg':'video','.flv':'video','.rm':'video','.rmvb':'video','.mp3':'audio','.wav':'audio','.ogg':'audio','.m4a':'audio','.swf':'flash','.zip':'archive','.rar':'archive'};
const normal=p=>path.resolve(p).replaceAll('\\','/');
// 路径先规范化（file://、%20、~），找不到时报一句人话，不把 ENOENT 原文丢给老师
const real=p=>{const f=fixPath(p);try{return fs.realpathSync(f);}catch(e){if(e.code==='ENOENT')throw Error('找不到这个文件（可能被移动、改名或删除了）：'+f);throw e;}};
class Files{
 constructor(cache){
  this.cache=cache;this.roots=new Set();this.tokens=new Map();this.urls=new Map();this.scans=new Map();
  // 高优前台队列 vs 低优后台队列（预缓存 / OCR / 文字提取 / 分步动画）；正在跑单个任务时前台新任务自动插队到所有低优任务之前
  this.highQueue=[];this.lowQueue=[];this.busy=false;
  // 正在转换中的任务去重表：相同文件并发 convert() 复用同一 Promise，且高优请求可将排队中的低优任务原地提权
  this.inflight=new Map();
 }
 /**
  * 按优先级排入单并发调度队列：priority='high'（前台打开）始终先于 priority='low'（后台预热/OCR/分步）执行。
  * 返回 { promise, promote }，promote() 可将仍在低优队列等待的任务立即提权到高优队列。
  */
 enqueue(priority='high',fn){
  let entry;
  const promise=new Promise((resolve,reject)=>{entry={fn,resolve,reject,priority:priority==='low'?'low':'high'};});
  if(entry.priority==='high')this.highQueue.push(entry);else this.lowQueue.push(entry);
  const promote=()=>{
   if(entry.priority==='high')return;
   const idx=this.lowQueue.indexOf(entry);
   if(idx>=0){this.lowQueue.splice(idx,1);entry.priority='high';this.highQueue.push(entry);}
  };
  this._drain();
  return {promise,promote};
 }
 _drain(){
  if(this.busy)return;
  const next=this.highQueue.shift()??this.lowQueue.shift();
  if(!next)return;
  this.busy=true;
  Promise.resolve().then(()=>next.fn()).then(next.resolve,next.reject).finally(()=>{this.busy=false;this._drain();});
 }
 authorize(p,dir=false){const actual=real(p);this.roots.add(dir?actual:path.dirname(actual));return normal(actual);}
 allowed(p){const actual=real(p);if(![...this.roots].some(root=>within(root,actual))&&!within(this.cache,actual))throw Error('请先在资料库选择这个文件或所在目录');return actual;}
 url(p){
  if(/^https?:\/\//i.test(p))return new URL(p).href;
  if(/^lesson:/i.test(p))return p;
  const actual=this.allowed(p);if(this.urls.has(actual))return this.urls.get(actual);
  const root=path.dirname(actual),token=crypto.randomBytes(18).toString('hex');this.tokens.set(token,root);
  const url='lesson://'+token+'/'+encodeURIComponent(path.basename(actual));this.urls.set(actual,url);return url;
 }
 resolve(url){const u=new URL(url),root=this.tokens.get(u.hostname);if(!root)throw Error('资源入口已失效');const rel=decodeURIComponent(u.pathname).replace(/^\//,'');if(rel.includes('\0')||rel.includes('\\')||rel.includes(':'))throw Error('资源路径不正确');const file=path.resolve(root,rel);if(!within(root,file))throw Error('超出课件目录');const real=fs.realpathSync(file);if(!within(root,real))throw Error('文件链接超出课件目录');return real;}
 async listDir(folder){const actual=this.allowed(folder),out=[];for(const e of await fs.promises.readdir(actual,{withFileTypes:true})){if(e.isSymbolicLink())continue;try{const file=path.join(actual,e.name),s=await fs.promises.stat(file);out.push({name:e.name,path:normal(file),dir:e.isDirectory(),size:s.size,mtime:s.mtimeMs});}catch{}}return out;}
 /** 一批文件的修改时间（资料整理按文件时间归档用）；没授权或不存在的跳过 */
 async stat(list){const out=[];for(const p of (Array.isArray(list)?list:[]).slice(0,2000)){try{const actual=this.allowed(String(p)),s=await fs.promises.stat(actual);if(s.isFile())out.push({path:String(p),mtime:s.mtimeMs,size:s.size});}catch{}}return out;}
 /** 计算文档转换缓存目录与缓存键 */
 async _docCacheInfo(actual,stat,ext){
  const md=['.md','.markdown'].includes(ext);
  const mode=['.ppt','.pptx'].includes(ext)?'slides':md?'md-v1':'pdf';
  const extra=md?'|'+await require('./mdInline.cjs').stamp(actual).catch(()=>''):'';
  const key=crypto.createHash('sha256').update(actual.toLowerCase()+'|'+stat.size+'|'+stat.mtimeMs+'|'+mode+'-v3'+extra).digest('hex');
  const folder=path.join(this.cache,'documents',key),pdf=path.join(folder,'document.pdf');
  return {md,mode,key,folder,pdf};
 }
 /** 检查缓存 manifest 是否完整有效 */
 _isManifestReady(existing){
  if(!existing)return false;
  if(existing.render==='images')return !!(existing.images?.length&&existing.images.every(x=>x&&x.path&&!x.pending&&fs.existsSync(x.path)));
  return !!(existing.pdf&&fs.existsSync(existing.pdf));
 }
 /** 只读极速检查一批 PPT / Word / Markdown 文件是否已命中本地转码缓存（供资料库小绿点与空闲预热跳过用） */
 async cacheStatus(list){
  const out={};
  for(const raw of (Array.isArray(list)?list:[]).slice(0,2000)){
   const k=String(raw||'');if(!k)continue;
   try{
    const actual=this.allowed(k),ext=path.extname(actual).toLowerCase();
    if(['.pdf','.zml'].includes(ext)){out[k]=true;continue;}
    if(!['.ppt','.pptx','.doc','.docx','.rtf','.md','.markdown'].includes(ext)){out[k]=false;continue;}
    const stat=await fs.promises.stat(actual);
    const {folder}=await this._docCacheInfo(actual,stat,ext);
    const existing=await readJSON(path.join(folder,'manifest.json'),null);
    out[k]=this._isManifestReady(existing);
   }catch{out[k]=false;}
  }
  return out;
 }
 /** 读小的纯文本文件（家长聊天记录、要求清单）：只限 txt / md / csv，200KB 以内 */
 async readText(p){const actual=this.allowed(String(p||''));if(!/\.(txt|md|csv)$/i.test(actual))throw Error('只能读取 txt / md / csv 文本文件');const s=await fs.promises.stat(actual);if(s.size>200*1024)throw Error('文本文件超过 200KB，请只保留需要的部分');const buf=await fs.promises.readFile(actual);const utf8=buf.toString('utf8');if(utf8.includes('\uFFFD')){try{return new TextDecoder('gbk').decode(buf);}catch{}}return utf8.replace(/^\uFEFF/,'');}
 async scan(root,{force=false}={}){
  const actual=this.authorize(root,true);if(!force&&this.scans.has(actual))return this.scans.get(actual);
  let visited=0;const read=async folder=>{const result={n:path.basename(folder),d:[],f:[]};const entries=await fs.promises.readdir(folder,{withFileTypes:true});for(const e of entries){if(e.isSymbolicLink()||e.name.startsWith('.')||['node_modules','$RECYCLE.BIN','System Volume Information'].includes(e.name))continue;const file=path.join(folder,e.name);try{if(e.isDirectory()){const child=await read(file);if(child.d.length||child.f.length)result.d.push(child);}else if(e.isFile()){const kind=EXT[path.extname(e.name).toLowerCase()];if(kind){const st=await fs.promises.stat(file);result.f.push([e.name,kind,st.size]);}}}catch{}if(++visited%250===0)await new Promise(r=>setImmediate(r));}return result;};
  const promise=read(actual);this.scans.set(actual,promise);try{return await promise;}catch(e){this.scans.delete(actual);throw e;}
 }
  /**
   * PPT 每页文字及位置（用来识别答案页）。先取文本框文字；整页是图片的幻灯片再用 Windows 自带 OCR 读已导出的图片。
   * 旧缓存没有 texts.json 时只读打开一次补齐，不重新导出图片。结果缓存在同一个转换目录里。
   */
  async slideTexts(input){
  const actual=this.allowed(input),stat=await fs.promises.stat(actual),ext=path.extname(actual).toLowerCase();
  if(!['.ppt','.pptx'].includes(ext))return null;
  const key=crypto.createHash('sha256').update(actual.toLowerCase()+'|'+stat.size+'|'+stat.mtimeMs+'|slides-v3').digest('hex');const dir=path.join(this.cache,'documents',key,'slides'),file=path.join(dir,'texts.json'),ocrFile=path.join(dir,'ocr.json');
  const lines=x=>(Array.isArray(x)?x:x&&typeof x==='object'?[x]:[]).filter(l=>l&&typeof l.t==='string').slice(0,120).map(l=>({t:l.t.slice(0,300),y:Number.isFinite(Number(l.y))?Number(l.y):undefined}));
  const readTexts=async()=>{const v=await readJSON(file,null);return Array.isArray(v)?v.map(x=>({lines:lines(x)})):null;};
  const readOcr=async()=>{const v=await readJSON(ocrFile,null);if(!v||typeof v!=='object')return null;return new Map((Array.isArray(v)?v:[v]).map(x=>[Number(x?.p),lines(x?.lines)]));};
  const merge=(pages,ocr)=>pages.map((p,i)=>p.lines.length?p:{lines:ocr?.get(i+1)??[]});
  const ps=(script,args,timeout)=>runProcess('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,script),...args],{timeout,lowPriority:true});
  // 其他系统没有 PowerPoint 自动化和系统 OCR：只用内置排版转换时顺手写下的 texts.json
  if(process.platform!=='win32')return readTexts();
  // 1.0.2 之前 ppt-export.ps1 误用整数版 Math.Min，y 只会是 0 或 1；这类旧缓存只重读文字，不重新导出图片
  const fixed=path.join(dir,'texts-y.ok');
  const stale=p=>!!p&&!fs.existsSync(fixed)&&p.some(x=>x.lines.length>1)&&p.every(x=>x.lines.every(l=>l.y===undefined||l.y===0||l.y===1));
  const pages=await readTexts(),ocr=await readOcr();if(pages&&!stale(pages)&&(ocr||pages.every(p=>p.lines.length)))return merge(pages,ocr);
  return this.enqueue('low',async()=>{
   let pages=await readTexts();
   if(stale(pages)){try{await ps('ppt-export.ps1',['-InputFile',actual,'-OutputDir',dir,'-TextOnly'],120000);pages=await readTexts();}catch{}await fs.promises.writeFile(fixed,'').catch(()=>{});}
   if(!pages){await fs.promises.mkdir(dir,{recursive:true});await ps('ppt-export.ps1',['-InputFile',actual,'-OutputDir',dir,'-TextOnly'],120000);pages=await readTexts();if(!pages)return null;}
   let ocr=await readOcr();
   const need=pages.map((_,i)=>i+1).filter(n=>!pages[n-1].lines.length&&fs.existsSync(path.join(dir,`slide-${String(n).padStart(4,'0')}.png`)));
   if(!ocr&&need.length){try{await ps('ocr-slides.ps1',['-Dir',dir,'-Pages',need.join(','),'-OutputFile',ocrFile],240000);}catch{}ocr=await readOcr();}
   return merge(pages,ocr);
  }).promise;
 }
  /**
   * PPT 分步：读 PPTX 里的单击动画，生成分步副本，用转换这份课件的同一种方式出图（失败时用内置排版）。
   * 返回 { pages: [{ page, clicks, frames: [{ click, wait, path?, w?, h?, pdf?, index? }] }] }，没有图的帧就是整页原图。
   * 课件要先 convert 过；结果缓存在同一个转换目录的 steps/ 里。
   */
  async slideSteps(input){
  const actual=this.allowed(input),stat=await fs.promises.stat(actual),ext=path.extname(actual).toLowerCase();
  if(ext!=='.pptx')return {pages:[]};
  const key=crypto.createHash('sha256').update(actual.toLowerCase()+'|'+stat.size+'|'+stat.mtimeMs+'|slides-v3').digest('hex');const folder=path.join(this.cache,'documents',key),dir=path.join(folder,'steps'),file=path.join(dir,'steps.json');
  const out=r=>({pages:(r.pages||[]).map(p=>({...p,frames:p.frames.map(f=>({...f,...(f.path?{path:normal(f.path)}:{}),...(f.pdf?{pdf:normal(f.pdf)}:{})}))}))});
  const valid=r=>r&&r.v===STEPS_V&&Array.isArray(r.pages)&&r.pages.every(p=>p.frames.every(f=>!f.path||fs.existsSync(f.path))&&p.frames.every(f=>!f.pdf||fs.existsSync(f.pdf)));
  const ready=await readJSON(file,null);if(valid(ready))return out(ready);
  const manifest=await readJSON(path.join(folder,'manifest.json'),null);if(!manifest)throw Error('请先打开这份课件');
  const res=await this.enqueue('low',async()=>{
   const again=await readJSON(file,null);if(valid(again))return again;
   await fs.promises.rm(dir,{recursive:true,force:true});await fs.promises.mkdir(dir,{recursive:true});
   const save=async r=>{await atomicJSON(file,{v:STEPS_V,...r});return {v:STEPS_V,...r};};
   let a;try{a=pptSteps.analyze(await fs.promises.readFile(actual));}catch(e){return save({pages:[],error:String(e?.message||e).slice(0,200)});}
   if(!a.slides.length)return save({pages:[]});
   const {deck,frames,index}=a.build();
   const pages=shots=>index.map(s=>({page:s.page,clicks:s.clicks,frames:s.frames.map(f=>({click:f.click,wait:f.wait,...(f.at>=0?shots[f.at]:{})}))}));
   if(!frames)return save({pages:pages([])});
   const deckFile=path.join(dir,'steps.pptx');await fs.promises.writeFile(deckFile,deck);
   try{
    let shots=null,engine=manifest.engine;
    if(engine==='local-office-slides'&&process.platform==='win32'){
     try{
      const img=path.join(dir,'img');await fs.promises.mkdir(img,{recursive:true});
      await runProcess('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'ppt-export.ps1'),'-InputFile',deckFile,'-OutputDir',img],{timeout:Math.max(240000,frames*1500),lowPriority:true});
      const m=await readJSON(path.join(img,'manifest.json'),null);
      const list=Array.from({length:frames},(_,i)=>({path:path.join(img,`slide-${String(i+1).padStart(4,'0')}.png`),w:Number(m?.width)||1600,h:Number(m?.height)||900}));
      if(list.every(x=>fs.existsSync(x.path)))shots=list;
     }catch{}
     engine='内置排版';
    }
    if(!shots){
     if(!this.office)throw Error('当前系统不能生成分步画面');
     const r=await this.office.convertWith(engine,{input:deckFile,ext:'.pptx',folder:path.join(dir,'conv')});
     if(r.render==='images'&&r.images?.length===frames)shots=r.images;
     else if(r.render==='pdf'&&r.pdf)shots=Array.from({length:frames},(_,i)=>({pdf:r.pdf,index:i}));
     else throw Error('分步画面数量不对');
    }
    return save({engine:manifest.engine,pages:pages(shots)});
   }catch(e){return save({pages:[],error:String(e?.message||e).slice(0,200)});}
   finally{await fs.promises.rm(deckFile,{force:true}).catch(()=>{});}
  }).promise;
  return out(res);
 }
  /** 题库导入：几张 PNG（data URL）用 Windows 自带 OCR 读出每行文字和上沿位置；其他系统返回 null，交给 AI 看图 */
  async ocrImages(list){
  if(process.platform!=='win32')return null;
  const imgs=(Array.isArray(list)?list:[]).slice(0,60).map(s=>/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(s||''))?.[1]).filter(Boolean);
  if(!imgs.length)return [];
  const dir=path.join(this.cache,'ocr-'+crypto.randomBytes(6).toString('hex'));await fs.promises.mkdir(dir,{recursive:true});
  try{
   for(const [i,b] of imgs.entries())await fs.promises.writeFile(path.join(dir,`slide-${String(i+1).padStart(4,'0')}.png`),Buffer.from(b,'base64'));
   const out=path.join(dir,'ocr.json');
   await this.enqueue('low',()=>runProcess('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'ocr-slides.ps1'),'-Dir',dir,'-Pages',imgs.map((_,i)=>i+1).join(','),'-OutputFile',out],{timeout:60000+imgs.length*20000,lowPriority:true})).promise.catch(()=>{});
   const v=await readJSON(out,[]);const by=new Map((Array.isArray(v)?v:[v]).map(x=>[Number(x?.p),(Array.isArray(x?.lines)?x.lines:x?.lines?[x.lines]:[]).filter(l=>typeof l?.t==='string').map(l=>({t:l.t.slice(0,500),y:Number(l.y),b:Number(l.b),ws:(Array.isArray(l.ws)?l.ws:[]).filter(w=>Array.isArray(w)&&typeof w[0]==='string'&&Number.isFinite(Number(w[1]))).slice(0,4).map(w=>[w[0].slice(0,20),Number(w[1])])}))]));
   return imgs.map((_,i)=>({lines:by.get(i+1)??[]}));
  }finally{await fs.promises.rm(dir,{recursive:true,force:true}).catch(()=>{});}
 }
 /**
  * 转换文档课件（支持优先级插队、相同文件并发复用 Promise、PPT 边转边看首屏秒开与极速内置排版兜底）：
  * - opts.priority: 'high'（默认前台打开，自动插队到低优任务前）| 'low'（后台静默预缓存）
  * - opts.progressive: true 时 PPT 首屏（第 1 页）就绪立即返回带完整页数占位的首批结果，其余页通过 opts.onPage 流式推送
  * - opts.fast: true 时绕开本机 Office COM 队列，直接走 office.cjs 内置渲染极速出图应急兜底
  */
 convert(input,progress=()=>{},opts={}){
  let actual;
  try{actual=this.allowed(input);}catch(e){return Promise.reject(e);}
  const cb=typeof progress==='function'?progress:()=>{};
  const priority=opts?.priority==='low'?'low':'high';
  const progressive=!!opts?.progressive;
  const fast=!!opts?.fast;
  const dedupKey=fast?actual+'|fast':actual;

  // 相同文件正在转换中：直接复用已有任务，合并进度回调，若本次为高优则原地将排队中的低优任务提权
  const active=this.inflight.get(dedupKey);
  if(active){
   active.progressListeners.add(cb);
   if(typeof opts?.onPage==='function')active.pageListeners.add(opts.onPage);
   if(priority==='high')active.promote?.();
   return progressive?active.progPromise:active.fullPromise;
  }

  const out=r=>({...r,pdf:r.pdf?normal(r.pdf):undefined,images:r.images?.map(x=>({...x,path:x.path?normal(x.path):''}))});

  // 极速模式兜底：不进 PowerPoint/Word COM 串行队列，直接用内置离屏排版窗口 2 秒出图
  if(fast){
   const progressListeners=new Set([cb]);
   const emitProgress=p=>{for(const fn of progressListeners)try{fn(p);}catch{}};
   const fullPromise=(async()=>{
    const stat=await fs.promises.stat(actual),ext=path.extname(actual).toLowerCase();
    if(['.pdf','.zml'].includes(ext))return {render:'pdf',pdf:normal(actual),cached:true,engine:'passthrough'};
    if(!this.office)throw Error('当前环境未初始化内置极速渲染器');
    const {folder}=await this._docCacheInfo(actual,stat,ext);
    const existing=await readJSON(path.join(folder,'manifest.json'),null);
    if(this._isManifestReady(existing))return {...out(existing),cached:true};
    const fastFolder=path.join(folder,'fast');
    await fs.promises.mkdir(fastFolder,{recursive:true});
    emitProgress({stage:'opening',message:'正在用极速内置排版打开…'});
    const r=['.pptx','.docx','.rtf','.md','.markdown'].includes(ext)
     ?await this.office.convertWith('内置排版',{input:actual,ext,folder:fastFolder,progress:emitProgress})
     :await this.office.convert({input:actual,ext,folder:fastFolder,progress:emitProgress});
    emitProgress({stage:'done',done:r.images?.length??1,total:r.images?.length??1});
    return {...out(r),cached:false,fast:true};
   })().finally(()=>this.inflight.delete(dedupKey));
   this.inflight.set(dedupKey,{progressListeners,pageListeners:new Set(),fullPromise,progPromise:fullPromise,promote:null});
   return fullPromise;
  }

  const progressListeners=new Set([cb]);
  const pageListeners=new Set(typeof opts?.onPage==='function'?[opts.onPage]:[]);
  const emitProgress=p=>{for(const fn of progressListeners)try{fn(p);}catch{}};
  const emitPage=ev=>{for(const fn of pageListeners)try{fn(ev);}catch{}};

  let resolveProg,rejectProg,progSettled=false;
  const progPromise=new Promise((res,rej)=>{resolveProg=v=>{if(!progSettled){progSettled=true;res(v);}};rejectProg=e=>{if(!progSettled){progSettled=true;rej(e);}};});
  let promoteFn=null;

  const fullPromise=(async()=>{
   const stat=await fs.promises.stat(actual),ext=path.extname(actual).toLowerCase();
   if(['.pdf','.zml'].includes(ext)){
    const h=await fs.promises.open(actual,'r');
    try{const buf=Buffer.alloc(1024);const {bytesRead}=await h.read(buf,0,buf.length,0);if(!buf.subarray(0,bytesRead).includes(Buffer.from('%PDF-')))throw Error('这份文件不是有效 PDF');}
    finally{await h.close();}
    const res={render:'pdf',pdf:normal(actual),cached:true,engine:'passthrough'};
    resolveProg(res);return res;
   }
   const {md,mode,folder,pdf}=await this._docCacheInfo(actual,stat,ext);
   if(!md&&!['.ppt','.pptx','.doc','.docx','.rtf'].includes(ext))throw Error('此格式暂不能转换为文档');
   const existing=await readJSON(path.join(folder,'manifest.json'),null);
   if(this._isManifestReady(existing)){
    const hit={...out(existing),cached:true};
    resolveProg(hit);return hit;
   }
   emitProgress({stage:'queued',message:'等待本机文档转换'});
   const fallback=async()=>{
    const r={...await this.office.convert({input:actual,ext,folder,progress:emitProgress}),cached:false};
    await atomicJSON(path.join(folder,'manifest.json'),r);
    emitProgress({stage:'done',done:r.images?.length??1,total:r.images?.length??1});
    const res=out(r);resolveProg(res);return res;
   };
   if(process.platform!=='win32'||md){
    if(!this.office)throw Error('当前系统还不能转换 PPT / Word，请先另存为 PDF 后再打开。');
    const q=this.enqueue(priority,async()=>{await fs.promises.mkdir(folder,{recursive:true});return fallback();});
    promoteFn=q.promote;
    return await q.promise;
   }
   const q=this.enqueue(priority,async()=>{
    await fs.promises.mkdir(folder,{recursive:true});
    emitProgress({stage:'opening',message:'只读打开文档'});
    try{return await this.windowsOffice(actual,mode,folder,pdf,emitProgress,emitPage,resolveProg,priority==='low');}
    catch(e){if(!this.office)throw e;try{return await fallback();}catch{throw e;}}
   });
   promoteFn=q.promote;
   // 若在检查 stat 期间收到了高优提权请求，立即同步提权
   if(record.promoted)promoteFn();
   return await q.promise;
  })();

  fullPromise.then(res=>resolveProg(res),err=>rejectProg(err)).finally(()=>this.inflight.delete(dedupKey));
  // 防止无人订阅 progPromise 时出现 UnhandledPromiseRejection
  progPromise.catch(()=>{});

  const record={
   progressListeners,
   pageListeners,
   fullPromise,
   progPromise,
   promoted:false,
   promote:()=>{record.promoted=true;promoteFn?.();},
  };
  this.inflight.set(dedupKey,record);
  return progressive?progPromise:fullPromise;
 }
 async windowsOffice(actual,mode,folder,pdf,progress,emitPage=()=>{},resolveProg=()=>{},lowPriority=false){
   if(mode==='slides'){
    const imageDir=path.join(folder,'slides');await fs.promises.mkdir(imageDir,{recursive:true});
    let metaCount=0,metaWidth=1600,metaHeight=900,lineBuf='';
    const readySlides=new Map();
    const tryEarlyResolve=()=>{
     // 首屏（第 1 页，index=0）落盘有效后立即放行渐进式首屏，并带上完整总页数占位数组，剩余页后台继续流式推送
     if(metaCount<1||!readySlides.has(0))return;
     const partial=readySlides.size<metaCount;
     const snap=Array.from({length:metaCount},(_,idx)=>readySlides.get(idx)??{path:'',w:metaWidth,h:metaHeight,pending:true});
     resolveProg({render:'images',images:snap,cached:false,partial,total:metaCount,engine:'local-office-slides'});
    };
    const handleLine=line=>{
     const s=line.trim();if(!s)return;
     if(s.startsWith('@@META ')){
      try{
       const m=JSON.parse(s.slice(7));
       metaCount=Number(m?.count)||0;metaWidth=Number(m?.width)||1600;metaHeight=Number(m?.height)||900;
       if(metaCount>0)progress({stage:'exporting',done:readySlides.size,total:metaCount,message:`正在准备第 1 / ${metaCount} 页…`});
      }catch{}
     }else if(s.startsWith('@@SLIDE ')){
      try{
       const info=JSON.parse(s.slice(8)),idx=Number(info?.index);
       if(!Number.isInteger(idx)||idx<0||!info?.file)return;
       const file=path.join(imageDir,String(info.file));
       if(!fs.existsSync(file)||fs.statSync(file).size<100)return;
       const img={path:normal(file),w:metaWidth,h:metaHeight};
       readySlides.set(idx,img);
       const total=metaCount||readySlides.size;
       progress({stage:'exporting',done:readySlides.size,total,message:`已导出 ${readySlides.size} / ${total} 页`});
       emitPage({path:normal(actual),index:idx,image:img,done:readySlides.size,total,manifestReady:false});
       tryEarlyResolve();
      }catch{}
     }
    };
    const onOutput=chunk=>{
     lineBuf+=String(chunk);
     const lines=lineBuf.split(/\r?\n/);
     lineBuf=lines.pop()??'';
     for(const l of lines)handleLine(l);
    };
    const runner=this._pptRunner??((args,opts)=>runProcess('powershell.exe',args,opts));
    await runner(['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'ppt-export.ps1'),'-InputFile',actual,'-OutputDir',imageDir],{timeout:240000,onOutput,lowPriority});
    if(lineBuf)handleLine(lineBuf);
    const manifest=await readJSON(path.join(imageDir,'manifest.json'),null);const expected=Number(manifest?.count||metaCount||0),images=[];
    if(!Number.isInteger(expected)||expected<1)throw Error('PowerPoint 没有可导出的幻灯片。请检查文件是否为空，或在 PowerPoint/WPS 中另存为 PDF 后打开。');
    const w=Number(manifest?.width)||metaWidth||1600,h=Number(manifest?.height)||metaHeight||900;
    for(let i=1;i<=expected;i++){
     const file=path.join(imageDir,`slide-${String(i).padStart(4,'0')}.png`);
     if(fs.existsSync(file)&&(await fs.promises.stat(file)).size>=100){
      const img={path:normal(file),w,h};
      images.push(img);
      if(!readySlides.has(i-1)){readySlides.set(i-1,img);emitPage({path:normal(actual),index:i-1,image:img,done:images.length,total:expected});}
     }
    }
    if(images.length!==expected)throw Error(`PowerPoint 仅导出了 ${images.length}/${expected} 张有效幻灯片。请检查 Office/WPS 转换状态，或另存为 PDF 后打开。`);
    const result={render:'images',images,cached:false,partial:false,total:images.length,engine:'local-office-slides'};
    await atomicJSON(path.join(folder,'manifest.json'),result);
    emitPage({path:normal(actual),index:images.length-1,image:images[images.length-1],done:images.length,total:images.length,manifestReady:true});
    progress({stage:'done',done:images.length,total:images.length});
    return result;
   }
   await runProcess('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',path.join(__dirname,'office-export.ps1'),'-InputFile',actual,'-OutputFile',pdf],{timeout:240000,lowPriority});const s=await fs.promises.stat(pdf);if(s.size<1000)throw Error('文档转换没有生成有效 PDF 页面。');const result={render:'pdf',pdf:normal(pdf),cached:false,engine:'local-office'};await atomicJSON(path.join(folder,'manifest.json'),result);progress({stage:'done',done:1,total:1});return result;
 }
}
module.exports={Files,EXT,normal,pathToFileURL};
