import { create } from 'zustand';
import { bus, WINDOW_ID } from './bus';
import { boardMaterial, normalizePath, onDocPageReady, onStepsReady } from './library';
import { isTempMaterialId, type StudentRecentEntry } from './recentLogic';
import {STUDENTS,SLOTS} from './mock';
import { host } from './host';
import type { Author, Material, Stroke, Tool, View, Student, LessonSlot, ChapterState, AnswerMark, DeskWin, SplitView } from './types';
import { BASE, DEFAULT_LIMIT, cascade, deskIds, latestBoard, matOfKey, syncDesk, tileDesk, tileIds, topZ, trimDesk } from './desk';
import { studentSubject, type SubjectId } from './subjects';
import { indexGroups } from './studyLogic';
import type { SimSync } from '../physics/model';
import { SCREEN, grownFor, isLong, longMaterial, scrollView } from './longBoard';
import { enterPage, settleView, stepBuild } from './slideSteps';

const W = new URLSearchParams(location.search).get('w');
export const ROLE = host.role ?? (W === 'student' ? 'student' : W === 'dock' ? 'dock' : 'teacher');
export type Skin = 'graphite' | 'midnight' | 'paper' | 'contrast';
import type { BoardSkin } from './palette';
export type { BoardSkin };
export { PEN_COLORS, STUDENT_COLOR, DARK_BOARDS, resolveColor } from './palette';
export type Pattern = 'none' | 'grid' | 'dots' | 'lines' | 'coord' | 'four' | 'tian';
export type Page = 'console' | 'schedule' | 'students' | 'study' | 'agents' | 'auto' | 'replay' | 'plugins';
export interface Shared {
  pgm: View; pgmMat: Material; boardSkin: BoardSkin; pattern: Pattern; eyeCare: number;
  ink: Record<string, Stroke[]>; studentTools: 'open' | 'locked' | 'hidden';
  inkOptions: { eraserMode:'stroke'|'segment'; eraserSize?:'s'|'m'|'l'; eraserV?:number; shapeSnap:boolean; /** 流畅优先：画布按 1 倍分辨率画、不画粉笔光晕 */ fluent?:boolean;
   /** 画圆方式（记住上次选的）：box 拖外接框 · center 先点圆心再拉半径 · tangent 先点切点、拖到圆心 */ circleMode?:'box'|'center'|'tangent';
   /** 圆心定圆 / 切点找圆画出来的圆默认标出圆心 O */ circleCenterMark?:boolean };
  drawAuthor: 'teacher' | 'student'; selectedInk: {key:string; ids:string[]} | null;
  curtain: number | null; spotlight: {x:number;y:number;r:number} | null; takeAt: number;
  sim: SimSync | null; tool: Tool; color: string; size: number; objKind: string;
  revealed: string[];   // 已向学生揭晓的答案页：materialId#page
  answerGuard: boolean; // 关闭后答案页不再对学生遮挡
  warm: {path:string;title:string}[]; // 学生窗口提前在后台加载的本地网页课件（课前检查通过的）
  subject: SubjectId; // 当前学生的学科：浮层等其它窗口靠它隐藏物理专属功能（students/studentId 是本地键，不同步）
  desk: DeskWin[];    // 学生画面里打开着的各项（黑板垫底），各自记住页码；当前项 = pgmMat
  deskLimit: number;  // 同时打开的课件上限（不含黑板），0 不限
  slideSteps: boolean; // PPT 按单击动画分步出现（关掉就整页显示）
  /** 1.7.0 学生窗口角落的上课按钮和课堂计时（老师端发布，学生窗口和浮层只读；按钮点了发 class 消息回老师端） */
  classBar: ClassBar | null;
  /** 1.9.0 学生界面简洁快速的左右分屏（课件+黑板 / 双课件并排 / 同课件双页对照） */
  splitView: SplitView | null;
}
export interface ClassBar {
  /** 设置里「学生窗口显示上课按钮」 */
  show: boolean;
  /** idle / starting / recording / stopping */
  phase: string;
  /** 开始录的时刻（课堂计时从这里算） */
  since: number;
  /** 到点了「要开始上课吗？」：给谁上；学生窗口那份只给老师点 */
  ask: { name: string; late: boolean; next: boolean } | null;
  /** 1.8.0 未开课时，临近或已到上课时间的排课信息（让开始上课按钮显眼标出课次防忘录） */
  upcoming?: { name: string; startAt: number; endAt: number; late: boolean } | null;
  /** 1.8.0 上课中已到达或超过下课时间点（让靠边低调的下课按钮重新变显眼提醒下课） */
  overtime?: { name?: string; endAt: number } | null;
  /** 1.8.0 未开课时检测到已在黑板上动笔或翻课件（供教师浮层与顶栏弹轻提醒） */
  inkUnrecorded?: { name?: string } | null;
  /** 1.8.0 同步给教师浮层的一键清空/恢复课面状态 */
  canClear?: boolean;
  canRestore?: boolean;
  clearOwner?: string;
}
interface Local {
  students:Student[]; slots:LessonSlot[]; learning:Record<string,ChapterState[][]>;
  skin: Skin; motion: boolean; page: Page; libraryOpen: boolean; rightOpen: boolean;
  libraryW: number; rightW: number; pinned: string[]; recents: string[]; studentRecents: Record<string, StudentRecentEntry[]>; favorites: string[]; expanded: string[];
  pvw: {mat:Material;view:View;teacherOnly?:boolean} | null; reader: {mat:Material;view:View;split:Material|null};
  notes: Record<string,string>; studentId: string; rec: {on:boolean;start:number};
  aiOpen: boolean; skinsOpen: boolean; paletteOpen: boolean; roots: string[]; saveError: string | null;
  answerMarks: Record<string, number[] | AnswerMark>;   // 文件路径 → 老师确认过的答案页（旧版只存页码）
  answerAutoDetect: boolean;   // 打开 PDF / PPT 时按文字自动识别答案页
  freeSubject: SubjectId;      // 自由课堂（不绑学生）用的学科，记住老师上次选的
  classOf: string;             // 学生画面上的板书、课件是给哪位学生的（最后一次改动时选中的学生）；'' = 不知道
}
/** 清空课堂前的样子，撤销时原样放回 */
export interface DeskSnap { desk: DeskWin[]; pgmMat: Material; pgm: View; sim: SimSync | null; revealed: string[]; ink: Record<string, Stroke[]>; history: Histories; classOf: string; splitView?: SplitView | null }
export interface InkChange { remove?: string[]; upsert?: Stroke[]; order?: string[] }
interface HistoryEntry { before: Stroke[]; after: Stroke[]; beforeOrder?:string[]; afterOrder?:string[] }
type Histories = Record<string, {undo: HistoryEntry[]; redo: HistoryEntry[]}>;
interface Actions {
  set: (p:Partial<Shared&Local>)=>void; setShared:(p:Partial<Shared>)=>void;
  addStroke:(key:string,s:Stroke,broadcast?:boolean)=>void;
  editInk:(key:string,changes:InkChange,actor?:Author)=>void;
  erase:(key:string,ids:string[],broadcast?:boolean)=>void;
  clearInk:(key:string,author?:string,broadcast?:boolean)=>void;
  undo:(key:string,author:string)=>void; redo:(key:string,author:string)=>void;
  open:(mat:Material,page?:number)=>void; cue:(mat:Material,view?:Partial<View>)=>void;
  take:()=>void; showNow:(mat:Material,view?:Partial<View>)=>void; pgmTo:(p:Partial<View>)=>void; touch:(id:string)=>void;
  /** 切到学生画面里已打开的一项（回到它原来的页码） */
  focusWin:(id:string)=>void;
  /** 改窗口的位置 / 样子（占满、浮动、收起） */
  setWin:(id:string,p:Partial<Pick<DeskWin,'rect'|'mode'>>)=>void;
  closeWin:(id:string)=>void;
  /** 再开一块黑板 */
  newBoard:()=>void;
  /** 开一块长黑板（一整条往下写） */
  newLongBoard:()=>void;
  /** 切到黑板 / 长黑板：回到最近用过的那块；没有就开一块；已经在长黑板上切长黑板 = 新开一块 */
  toBoard:(long:boolean)=>void;
  /** 当前项和最近用过的课件并排摆开 */
  tileWins:()=>void;
  /** 开启或切换左右分屏模式（board=课件+黑板；dual=双课件并排；same=同课件双页对照） */
  openSplit:(kind:SplitView['kind'],rightId?:string)=>void;
  /** 退出左右分屏，保留两侧翻页进度 */
  closeSplit:()=>void;
  /** 左右分屏两侧互换位置 */
  swapSplit:()=>void;
  /** 左右分屏按侧独立翻页（或滚动长黑板） */
  stepSplitSide:(side:'left'|'right',dir:1|-1)=>void;
  /** 切换左右分屏当前激活侧 */
  setSplitActive:(side:'left'|'right')=>void;
  /** 清空课堂：关掉所有课件和其它黑板，黑板擦干净，课件上的公开笔迹清掉（老师私有批注保留）。返回清空前的样子 */
  clearDesk:()=>DeskSnap;
  /** 撤销清空：放回清空前的课件和笔迹；清空后新写的笔迹、新开的课件也留着 */
  restoreDesk:(snap:DeskSnap)=>void;
}
export type State=Shared&Local&Actions;
export const inkKey=(materialId:string,page:number)=>`${materialId}#${page}`;
export const defaultView=(mat:Material,p:Partial<View>={}):View=>({materialId:mat.id,page:0,slide:0,fit:mat.kind==='board'?'page':mat.pages.some(x=>(x.slides?.length??0)>1)?'slides':mat.pages[0]?.h>mat.pages[0]?.w?'width':'page',zoom:1,...(isLong(mat)?{y:0}:{}),...p});
export const SHARED_KEYS:(keyof Shared)[]=['pgm','pgmMat','boardSkin','pattern','eyeCare','ink','studentTools','inkOptions','drawAuthor','selectedInk','curtain','spotlight','takeAt','sim','tool','color','size','objKind','revealed','answerGuard','warm','subject','desk','deskLimit','slideSteps','classBar','splitView'];
const LOCAL_KEYS:(keyof Local)[]=['students','slots','learning','skin','motion','libraryOpen','rightOpen','libraryW','rightW','pinned','recents','studentRecents','favorites','expanded','notes','studentId','roots','reader','pvw','answerMarks','answerAutoDetect','freeSubject','classOf'];
const board=boardMaterial();
// contextBridge 传进来的对象不可扩展：撤销记录等要原地修改的数据必须先深拷贝，否则第一次在新页面书写就抛错
const stored = (()=>{if(host.electron)return host.initial?JSON.parse(JSON.stringify(host.initial)):{};if(ROLE!=='teacher')return {};try{return JSON.parse(localStorage.getItem('cs.v2.teacher')||'{}');}catch{return {};}})();
const history:Histories=ROLE==='teacher'?(stored.history as Histories??{}):{};
const sharedInit:Shared={pgm:defaultView(board),pgmMat:board,boardSkin:'ivory',pattern:'grid',eyeCare:0,ink:{},studentTools:'open',inkOptions:{eraserMode:'segment',eraserSize:'m',eraserV:2,shapeSnap:true},drawAuthor:'teacher',selectedInk:null,curtain:null,spotlight:null,takeAt:0,sim:null,tool:'pen',color:'ink',size:3,objKind:'block',revealed:[],answerGuard:true,warm:[],subject:'physics',desk:[],deskLimit:DEFAULT_LIMIT,slideSteps:true,classBar:null,splitView:null,...stored.shared};
// 上次存下的上课状态不作数：教师窗口起来后按录像的真实状态重新发布
sharedInit.classBar=null;
if(!Array.isArray(sharedInit.desk))sharedInit.desk=[];
if(!Number.isFinite(sharedInit.deskLimit))sharedInit.deskLimit=DEFAULT_LIMIT;
// A restarted simulation resumes paused; no hidden elapsed-time jump.
if(sharedInit.sim)sharedInit.sim={...sharedInit.sim,playing:false};
// 0.8.1 起橡皮默认局部擦除（像真橡皮）；旧存档里的整笔擦除是当时的默认值，不是老师选的
if(!sharedInit.inkOptions.eraserV)sharedInit.inkOptions={...sharedInit.inkOptions,eraserMode:'segment',eraserSize:'m',eraserV:2};
const localInit:Local={students:host.electron?[]:STUDENTS,slots:host.electron?[]:SLOTS,learning:{},skin:'graphite',motion:true,page:'console',libraryOpen:true,rightOpen:true,libraryW:300,rightW:340,pinned:[],recents:[],studentRecents:{},favorites:[],expanded:[],pvw:null,reader:{mat:board,view:defaultView(board),split:null},notes:{},studentId:host.electron?'free':'junyu',rec:{on:false,start:0},aiOpen:false,skinsOpen:false,paletteOpen:false,roots:[],saveError:null,answerMarks:{},answerAutoDetect:true,freeSubject:'physics',classOf:'',...(ROLE==='teacher'?stored.local:{})};
if(!localInit.studentRecents||typeof localInit.studentRecents!=='object'||Array.isArray(localInit.studentRecents))localInit.studentRecents={};
// 0.7 之前的存档 shared 里没有 subject：按当前学生推一次
const inferredSubject=!(stored.shared&&'subject'in stored.shared);
if(inferredSubject){const stu=localInit.students.find((x)=>x.id===localInit.studentId);sharedInit.subject=stu?studentSubject(stu):localInit.freeSubject;}

/** Single public projection for every initial snapshot and publication. */
export function publicState(s:Shared):Shared {
 // 学生画面里打开着的每一项（含分屏右项）都要带上笔迹（切回来、浮动窗口里都要看得到），老师的私有笔迹除外
 const ids=deskIds(s.pgmMat.id,s.desk,s.splitView?.rightId);
 const ink=Object.fromEntries(Object.entries(s.ink).filter(([key])=>ids.has(matOfKey(key))).map(([key,strokes])=>[key,strokes.filter(x=>x.layer!=='private')]));
 return {...Object.fromEntries(SHARED_KEYS.map(k=>[k,s[k]])),ink} as Shared;
}
function publicChanges(key:string,c:InkChange,previous:Stroke[],st:Shared):InkChange|null {
 if(!deskIds(st.pgmMat.id,st.desk,st.splitView?.rightId).has(matOfKey(key)))return null;
 const publicIds=new Set(previous.filter(x=>x.layer!=='private').map(x=>x.id));
 return {remove:(c.remove??[]).filter(id=>publicIds.has(id)),upsert:(c.upsert??[]).filter(x=>x.layer!=='private'),order:c.order?.filter(id=>(st.ink[key]??[]).some(x=>x.id===id&&x.layer!=='private'))};
}
/** 切到一项时的演示播放状态：回到它上次的参数和进度（暂停），没有就从头开始 */
function simFor(m:Material,cur:SimSync|null,saved?:unknown):SimSync|null{
 if(!(m.scene||(m as {s3d?:unknown}).s3d))return null;
 const rev=(cur?.rev??0)+1,s=saved as SimSync|undefined;
 if(s&&s.matId===m.id){const offset=s.playing?s.offset+Math.max(0,Date.now()-s.startedAt)/1000*s.rate:s.offset;return {...s,playing:false,startedAt:0,offset:Number.isFinite(offset)?offset:0,rev};}
 return {matId:m.id,playing:false,startedAt:0,offset:0,rate:1,rev,params:m.scene?.params??{}};
}
export const useStore=create<State>()((set,get)=>{
 // 打开的课件集合变了（换项、开新窗口）就必须同步公开笔迹；仅在真正发出 clean.ink 时更新 sentInkIds，
 // 防止 useStore.subscribe 回调里嵌套调用 setShared（如发布 classBar）提前改写标记、吞掉外层上屏的笔迹同步
 let sentInkIds='';
 const push=(p:Partial<Shared>)=>{const clean=Object.fromEntries(Object.entries(p).filter(([k])=>SHARED_KEYS.includes(k as keyof Shared)));const ids=[...deskIds(get().pgmMat.id,get().desk,get().splitView?.rightId)].sort().join('|');if('ink'in clean||ids!==sentInkIds){clean.ink=publicState(get()).ink;sentInkIds=ids;}bus.post({t:'shared',patch:clean});};
 const edit=(key:string,c:InkChange,actor:Author='teacher',broadcast=true,track=true)=>{
  let prev=get().ink[key]??[];
  if(ROLE==='student'&&get().drawAuthor==='student'){
   if(get().studentTools!=='open')return;
   const own=new Set(prev.filter(x=>x.author==='student').map(x=>x.id));
   c={remove:(c.remove??[]).filter(x=>own.has(x)),upsert:(c.upsert??[]).filter(x=>x.author==='student'&&x.layer!=='private')};
   actor='student';
  }
  const incoming=new Map((c.upsert??[]).map(x=>[x.id,x])); const removed=new Set(c.remove??[]);
  const touched=new Set([...removed,...incoming.keys()]);
  const before=prev.filter(x=>touched.has(x.id));
  const next=prev.filter(x=>!removed.has(x.id)||incoming.has(x.id)).map(x=>{const v=incoming.get(x.id);incoming.delete(x.id);return v??x;});
  next.push(...incoming.values());
  if(c.order){const rank=new Map(c.order.map((id,i)=>[id,i]));next.sort((a,b)=>(rank.get(a.id)??1e9)-(rank.get(b.id)??1e9));}
  const after=next.filter(x=>touched.has(x.id));
  if(JSON.stringify(before)===JSON.stringify(after))return;
  if(ROLE==='teacher'&&track){const h=history[key+'|'+actor]??={undo:[],redo:[]};h.undo.push({before,after,beforeOrder:prev.map(x=>x.id),afterOrder:next.map(x=>x.id)});if(h.undo.length>60)h.undo.shift();h.redo=[];}
  set({ink:{...get().ink,[key]:next}});
  if(broadcast){const pc=publicChanges(key,c,prev,get());if(pc&&((pc.remove?.length??0)||(pc.upsert?.length??0)))bus.post({t:'edit',key,...pc,actor});}
 };
 const travel=(key:string,actor:string,redo:boolean)=>{
  if(ROLE!=='teacher'){bus.post({t:'history',key,actor,redo});return;}
  const h=history[key+'|'+actor];if(!h)return;const item=(redo?h.redo:h.undo).pop();if(!item)return;
  const desired=redo?item.after:item.before,previous=redo?item.before:item.after;
  edit(key,{remove:previous.map(x=>x.id),upsert:desired,order:redo?item.afterOrder:item.beforeOrder},actor as Author,true,false);
  (redo?h.undo:h.redo).push(item);
 };
 return {...sharedInit,...localInit,
 set:(p)=>{set(p);const sp:Record<string,unknown>=Object.fromEntries(Object.entries(p).filter(([k])=>SHARED_KEYS.includes(k as keyof Shared)));if(ROLE==='teacher'&&('studentId' in p||'students' in p)){const ns=get(),stu=ns.students.find((x)=>x.id===ns.studentId),sub=stu?studentSubject(stu):ns.freeSubject;if(sub!==ns.subject){set({subject:sub});sp.subject=sub;}}if(Object.keys(sp).length)push(sp as Partial<Shared>);},
 setShared:(p)=>{set(p);push(p);},
 editInk:(key,c,actor)=>edit(key,c,actor),
 addStroke:(key,s,b=true)=>edit(key,{upsert:[s]},s.author,b),
 erase:(key,ids,b=true)=>edit(key,{remove:ids},get().drawAuthor,b),
 clearInk:(key,author,b=true)=>edit(key,{remove:(get().ink[key]??[]).filter(s=>!author||s.author===author).map(s=>s.id)},(author??'teacher') as Author,b),
 undo:(k,a)=>travel(k,a,false),redo:(k,a)=>travel(k,a,true),
 open:(mat,page=0)=>{get().touch(mat.id);set({reader:{mat,view:defaultView(mat,{page}),split:null}});},
 cue:(mat,view)=>{get().touch(mat.id);set({pvw:{mat,view:defaultView(mat,view)}});},
 take:()=>{const p=get().pvw;if(!p||p.teacherOnly)return;get().showNow(p.mat,p.view);set({pvw:null});},
 // 上屏：已经打开过的课件直接切回去（没指定页码就回到上次那页）；新的加进学生画面，超过上限关掉最久没用的
 showNow:(mat,view)=>{get().touch(mat.id);const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);const i=desk.findIndex(w=>w.id===mat.id);let m=mat,v:View;
  if(i>=0){const w=desk[i];if(mat.kind==='board')m=w.mat;v=view?defaultView(m,view):w.view;desk[i]={...w,mat:m,view:v,mode:w.mode==='min'?(w.prev??'max'):w.mode,z:topZ(desk)+1,at:Date.now()};}
  else{v=defaultView(m,view);desk.push({id:m.id,mat:m,view:v,rect:cascade(desk),mode:'max',z:topZ(desk)+1,at:Date.now()});}
  // 分屏模式下的兼容流转：若在「课件+黑板」模式下上屏新课件，左侧换新课件、右侧黑板保留；若在「双课件」模式且激活在右侧则换右侧课件；其余情况退出同页分屏回到整屏
  let nextSplit:SplitView|null=st.splitView;
  if(nextSplit){
   if(nextSplit.kind==='board'){
    if(m.kind==='board')nextSplit=null;
    else nextSplit={...nextSplit,activeSide:'left'};
   }else if(nextSplit.kind==='dual'){
    if(nextSplit.activeSide==='right'&&m.id!==st.pgmMat.id){
     const trimmed=trimDesk(desk,m.id,st.deskLimit);
     get().setShared({desk:trimmed,splitView:{...nextSplit,rightId:m.id,rightView:v,activeSide:'right'},takeAt:Date.now(),curtain:null,spotlight:null,selectedInk:null});
     return;
    }
    if(m.id===nextSplit.rightId)nextSplit=null;
   }else if(nextSplit.kind==='same'&&m.id!==st.pgmMat.id){
    nextSplit=null;
   }
  }
  get().setShared({desk:trimDesk(desk,m.id,st.deskLimit),pgmMat:m,pgm:v,splitView:nextSplit,takeAt:Date.now(),curtain:null,spotlight:null,selectedInk:null,sim:simFor(m,st.sim,i>=0?desk[i].sim:undefined)});},
 focusWin:id=>{const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);const i=desk.findIndex(w=>w.id===id);if(i<0)return;const w=desk[i];
  desk[i]={...w,mode:w.mode==='min'?(w.prev??'max'):w.mode,z:topZ(desk)+1,at:Date.now()};
  if(id===st.pgmMat.id){get().setShared({desk});return;}
  // 若从列表切到了当前分屏右侧项或同页分屏切走课件，自动退出分屏避免左右画面撞同一个 ID
  const nextSplit=st.splitView&&(st.splitView.kind==='same'||st.splitView.rightId===id)?null:st.splitView;
  get().touch(id);get().setShared({desk,pgmMat:w.mat,pgm:w.view,...(nextSplit!==st.splitView?{splitView:nextSplit}:{}),curtain:null,spotlight:null,selectedInk:null,sim:simFor(w.mat,st.sim,w.sim)});},
 setWin:(id,p)=>{const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);const i=desk.findIndex(w=>w.id===id);if(i<0||id===BASE)return;const w=desk[i];
  const mode=p.mode??w.mode;desk[i]={...w,...p,mode,prev:mode==='min'&&w.mode!=='min'?w.mode:w.prev,z:p.mode&&p.mode!=='min'?topZ(desk)+1:w.z};
  // 收起当前项：回到黑板（或最近用过的浮动窗口）
  if(mode==='min'&&id===st.pgmMat.id){get().setShared({desk});get().focusWin(desk.filter(x=>x.id!==id&&x.mode==='normal').sort((a,b)=>b.z-a.z)[0]?.id??BASE);return;}
  get().setShared({desk});},
 closeWin:id=>{if(id===BASE)return;const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  const nextSplit=st.splitView&&(st.splitView.rightId===id||id===st.pgmMat.id)?null:st.splitView;
  if(id===st.pgmMat.id){const rest=desk.filter(x=>x.id!==id);const next=rest.filter(x=>x.mode!=='min'||x.id===BASE).sort((a,b)=>b.at-a.at)[0]??rest.find(x=>x.id===BASE)!;const j=rest.indexOf(next);rest[j]={...next,mode:next.mode==='min'?(next.prev??'max'):next.mode,z:topZ(rest)+1,at:Date.now()};
   get().setShared({desk:rest,pgmMat:next.mat,pgm:next.view,splitView:nextSplit,curtain:null,spotlight:null,selectedInk:null,sim:simFor(next.mat,st.sim,next.sim)});return;}
  get().setShared({desk:desk.filter(x=>x.id!==id),...(nextSplit!==st.splitView?{splitView:nextSplit}:{})});},
 newBoard:()=>{const n=get().desk.filter(w=>w.mat.kind==='board'&&!isLong(w.mat)).length+1;const b:Material={...boardMaterial(),id:'board-'+Date.now().toString(36),title:'黑板 '+n};get().showNow(b);},
 newLongBoard:()=>{get().showNow(longMaterial(get().desk.filter(w=>isLong(w.mat)).length+1));},
 // 切黑板：回到最近用过的那块（板书还在）；已经在长黑板上再点「长黑板」才新开一块
 toBoard:long=>{const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  if(long&&isLong(st.pgmMat)){st.newLongBoard();return;}
  const w=latestBoard(desk,long);if(w){st.focusWin(w.id);return;}
  if(long)st.newLongBoard();else st.focusWin(BASE);},
 tileWins:()=>{const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);const ids=tileIds(desk,st.pgmMat.id);if(ids.length<2)return;const next=tileDesk(desk,ids);const cur=next.find(w=>w.id===ids[0])!;cur.at=Date.now();cur.z=topZ(next)+1;
  if(cur.id===st.pgmMat.id)get().setShared({desk:next,splitView:null});else get().setShared({desk:next,pgmMat:cur.mat,pgm:cur.view,splitView:null,curtain:null,spotlight:null,selectedInk:null,sim:simFor(cur.mat,st.sim,cur.sim)});},
 openSplit:(kind,rightId)=>{
  const st=get();
  const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  // 先把旧分屏右侧的 view 存回 desk，不丢翻页位置
  if(st.splitView&&st.splitView.kind!=='same'&&st.splitView.rightId&&st.splitView.rightView){
   const ri=desk.findIndex(w=>w.id===st.splitView!.rightId);
   if(ri>=0)desk[ri]={...desk[ri],view:st.splitView.rightView};
  }
  const ratio=st.splitView?.ratio??0.5;
  if(kind==='same'){
   const m=st.pgmMat,lv=st.pgm;
   const nextPage=m.pages.length>1?(lv.page+1<m.pages.length?lv.page+1:Math.max(0,lv.page-1)):0;
   const rv=defaultView(m,{page:nextPage,fit:lv.fit==='region'?defaultView(m).fit:lv.fit});
   get().setShared({desk,pgmMat:m,pgm:lv,splitView:{kind:'same',ratio,rightId:m.id,rightView:rv,activeSide:'left'},curtain:null,spotlight:null,selectedInk:null});
   return;
  }
  if(kind==='board'){
   let leftMat=st.pgmMat,leftView=st.pgm,rightMat:Material,rightView:View;
   if(st.pgmMat.kind!=='board'){
    const bw=(rightId?desk.find(w=>w.id===rightId&&w.mat.kind==='board'):undefined)??latestBoard(desk,true)??latestBoard(desk,false)??desk.find(w=>w.id===BASE)!;
    rightMat=bw.mat;rightView=bw.view;
   }else{
    const docWin=desk.filter(w=>w.mat.kind!=='board').sort((a,b)=>b.at-a.at)[0];
    if(docWin){
     leftMat=docWin.mat;leftView=docWin.view;
     rightMat=st.pgmMat;rightView=st.pgm;
    }else{
     const otherB=desk.find(w=>w.mat.kind==='board'&&w.id!==st.pgmMat.id);
     if(otherB){rightMat=otherB.mat;rightView=otherB.view;}
     else{
      const nb:Material={...boardMaterial(),id:'board-'+Date.now().toString(36),title:'黑板 2'};
      const nv=defaultView(nb);
      desk.push({id:nb.id,mat:nb,view:nv,rect:cascade(desk),mode:'max',z:topZ(desk)+1,at:Date.now()});
      rightMat=nb;rightView=nv;
     }
    }
   }
   get().setShared({desk,pgmMat:leftMat,pgm:leftView,splitView:{kind:'board',ratio,rightId:rightMat.id,rightView,activeSide:'left'},curtain:null,spotlight:null,selectedInk:null});
   return;
  }
  // kind === 'dual'：当前课件 + 最近另一课件并排
  let leftMat=st.pgmMat,leftView=st.pgm;
  if(leftMat.kind==='board'){
   const docs=desk.filter(w=>w.mat.kind!=='board').sort((a,b)=>b.at-a.at);
   if(docs.length>=2){leftMat=docs[0].mat;leftView=docs[0].view;}
  }
  const rw=(rightId?desk.find(w=>w.id===rightId&&w.id!==leftMat.id):undefined)
   ??desk.filter(w=>w.id!==leftMat.id&&w.mat.kind!=='board').sort((a,b)=>b.at-a.at)[0]
   ??desk.filter(w=>w.id!==leftMat.id).sort((a,b)=>b.at-a.at)[0];
  if(!rw)return;
  get().setShared({desk,pgmMat:leftMat,pgm:leftView,splitView:{kind:'dual',ratio,rightId:rw.id,rightView:rw.view,activeSide:'left'},curtain:null,spotlight:null,selectedInk:null});
 },
 closeSplit:()=>{
  const st=get();if(!st.splitView)return;
  const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  if(st.splitView.kind!=='same'&&st.splitView.rightId&&st.splitView.rightView){
   const i=desk.findIndex(w=>w.id===st.splitView!.rightId);
   if(i>=0)desk[i]={...desk[i],view:st.splitView.rightView};
  }
  get().setShared({desk,splitView:null,selectedInk:null});
 },
 swapSplit:()=>{
  const st=get(),sv=st.splitView;if(!sv)return;
  const nextSide=sv.activeSide==='left'?'right':'left';
  if(sv.kind==='same'){
   const rv=sv.rightView??st.pgm;
   get().setShared({pgm:rv,splitView:{...sv,rightView:st.pgm,activeSide:nextSide},selectedInk:null});
   return;
  }
  const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  const rw=desk.find(w=>w.id===sv.rightId);if(!rw)return;
  const rv=sv.rightView??rw.view;
  const li=desk.findIndex(w=>w.id===st.pgmMat.id),ri=desk.findIndex(w=>w.id===rw.id);
  if(li>=0)desk[li]={...desk[li],mat:st.pgmMat,view:st.pgm};
  if(ri>=0)desk[ri]={...desk[ri],mat:rw.mat,view:rv};
  get().setShared({desk,pgmMat:rw.mat,pgm:rv,splitView:{...sv,rightId:st.pgmMat.id,rightView:st.pgm,activeSide:nextSide},selectedInk:null});
 },
 stepSplitSide:(side,dir)=>{
  const st=get(),sv=st.splitView;
  if(!sv||side==='left'){
   get().setShared({pgm:stepView(st.pgmMat,st.pgm,dir),...(sv?{splitView:{...sv,activeSide:'left'}}:{}),selectedInk:null});
   return;
  }
  const rMat=sv.kind==='same'?st.pgmMat:st.desk.find(w=>w.id===sv.rightId)?.mat;
  if(!rMat)return;
  const rv0=sv.rightView??defaultView(rMat);
  const nextRv=stepView(rMat,rv0,dir);
  const desk=sv.kind==='same'?undefined:st.desk.map(w=>w.id===sv.rightId?{...w,view:nextRv}:w);
  get().setShared({...(desk?{desk}:{}),splitView:{...sv,rightView:nextRv,activeSide:'right'},selectedInk:null});
 },
 setSplitActive:side=>{
  const sv=get().splitView;
  if(sv&&sv.activeSide!==side)get().setShared({splitView:{...sv,activeSide:side}});
 },
 clearDesk:()=>{const st=get();const desk=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  const ids=new Set(desk.map(w=>w.id)),boards=new Set(desk.filter(w=>w.mat.kind==='board').map(w=>w.id));
  const ink={...st.ink},before:Record<string,Stroke[]>={},hist:Histories={};
  for(const key of Object.keys(st.ink)){const m=matOfKey(key);if(!ids.has(m))continue;before[key]=st.ink[key];
   const keep=boards.has(m)?[]:st.ink[key].filter(s=>s.layer==='private');if(keep.length)ink[key]=keep;else delete ink[key];
   // 撤销记录也一起拿走：留着的话 Ctrl+Z 会把上一位学生的笔迹画回来
   for(const h of Object.keys(history))if(h.startsWith(key+'|')){hist[h]=history[h];delete history[h];}}
  const b=boardMaterial(),v=defaultView(b);
  get().setShared({desk:[{id:BASE,mat:b,view:v,rect:[0,0,1,1],mode:'max',z:0,at:Date.now()}],pgmMat:b,pgm:v,splitView:null,ink,sim:null,curtain:null,spotlight:null,selectedInk:null,revealed:[],takeAt:Date.now()});
  return {desk,pgmMat:st.pgmMat,pgm:st.pgm,sim:st.sim,revealed:st.revealed,ink:before,history:hist,classOf:st.classOf,splitView:st.splitView};},
 restoreDesk:snap=>{const st=get();const now=syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView);
  const old=new Set(snap.desk.map(w=>w.id)),desk=[...snap.desk,...now.filter(w=>!old.has(w.id))];
  const ink={...st.ink};for(const[key,strokes]of Object.entries(snap.ink)){const have=new Set(strokes.map(s=>s.id));ink[key]=[...strokes,...(st.ink[key]??[]).filter(s=>!have.has(s.id))];}
  for(const[h,v]of Object.entries(snap.history))if(!history[h])history[h]=v;
  const cur=snap.desk.find(w=>w.id===snap.pgmMat.id);
  get().setShared({desk,pgmMat:snap.pgmMat,pgm:snap.pgm,splitView:snap.splitView??null,ink,sim:cur?snap.sim:null,revealed:[...new Set([...snap.revealed,...st.revealed])],curtain:null,spotlight:null,selectedInk:null,takeAt:Date.now()});
  set({classOf:snap.classOf});},
 pgmTo:p=>get().setShared({pgm:{...get().pgm,...p},selectedInk:null}),
 touch:id=>{
  if(isTempMaterialId(id))return;
  const st=get();
  const recents=[id,...st.recents.filter(x=>x!==id)].slice(0,60);
  if(st.studentId&&st.studentId!=='free'){
   const prev=st.studentRecents?.[st.studentId]??[];
   const nextList=[{id,at:Date.now()},...prev.filter(x=>x.id!==id)].slice(0,60);
   set({recents,studentRecents:{...(st.studentRecents??{}),[st.studentId]:nextList}});
  }else{
   set({recents});
  }
 },
 };
});
let saveTimer:number|undefined;let persistQueue=Promise.resolve();
// 主进程手里已经有的每页笔迹 / 每组撤销记录（按对象比较）。存盘只发有改动的那几份，写满几十页后不必每写一笔都把
// 整份课堂（可达 20 MB）复制给主进程。撤销记录是就地 push / shift / pop 的，用两端的条目和长度判断有没有变。
const sentInk=new Map<string,Stroke[]>(),sentHist=new Map<string,unknown[]>();
type Hist=Histories[string];
const histMark=(h:Hist)=>[h,h.undo,h.undo.length,h.undo[0],h.undo.at(-1),h.redo,h.redo.length,h.redo.at(-1)];
const sameMark=(a:unknown[]|undefined,b:unknown[])=>!!a&&a.length===b.length&&a.every((x,i)=>x===b[i]);
if(host.electron&&ROLE==='teacher'){for(const[k,v]of Object.entries(useStore.getState().ink))sentInk.set(k,v);for(const[k,h]of Object.entries(history))sentHist.set(k,histMark(h));}
/** 1.8.0 清理早已关闭的陈年旧课件与无笔迹孤儿撤销栈（保留全部真实笔迹 shared.ink 及最近 8 页有笔迹非活跃页的近期撤销栈） */
function pruneInactiveHistory(s: State) {
 const active=new Set<string>([BASE,s.pgmMat.id,...s.desk.map(w=>w.id),s.reader?.mat?.id??'',s.reader?.split?.id??'',s.pvw?.mat?.id??'']);
 const inactiveKeys:string[]=[];
 for(const k of Object.keys(history)){
  const h=history[k];
  if(!h||(!h.undo.length&&!h.redo.length)){delete history[k];continue;}
  const pipe=k.lastIndexOf('|'),inkK=pipe>=0?k.slice(0,pipe):k,matId=matOfKey(inkK);
  if(active.has(matId)){
   if(h.undo.length>60)h.undo=h.undo.slice(-60);
   if(h.redo.length>30)h.redo=h.redo.slice(-30);
   continue;
  }
  // 非活跃页面且页面上已无任何笔迹：孤儿僵尸栈直接清理
  if(!(s.ink[inkK]?.length)){delete history[k];continue;}
  inactiveKeys.push(k);
 }
 // 仅保留最近最多 8 个有笔迹的非活跃页面（每页最多保留最近 10 步撤销），淘汰超出水位的陈年历史撤销栈
 const dropCount=Math.max(0,inactiveKeys.length-8);
 for(let i=0;i<dropCount;i++)delete history[inactiveKeys[i]];
 for(const k of inactiveKeys.slice(dropCount)){
  const h=history[k];
  if(h.undo.length>10)h.undo=h.undo.slice(-10);
  if(h.redo.length>5)h.redo=h.redo.slice(-5);
 }
}
export function flushStore(){
 if(ROLE!=='teacher')return Promise.resolve();clearTimeout(saveTimer);const s=useStore.getState();
 pruneInactiveHistory(s);
 const value={shared:Object.fromEntries(SHARED_KEYS.map(k=>[k,s[k]])),local:Object.fromEntries(LOCAL_KEYS.map(k=>[k,s[k]])),history};
 if(host.electron){
  const inkNow=Object.entries(s.ink),histNow=Object.entries(history).map(([k,h])=>[k,h,histMark(h)] as const);
  const ink=Object.fromEntries(inkNow.filter(([k,v])=>sentInk.get(k)!==v)),hist=Object.fromEntries(histNow.filter(([k,,m])=>!sameMark(sentHist.get(k),m)).map(([k,h])=>[k,h]));
  const delta={...value,shared:{...value.shared,ink},history:hist,inkKeys:inkNow.map(([k])=>k),historyKeys:histNow.map(([k])=>k)};
  const sent=()=>{const ik=new Set(delta.inkKeys),hk=new Set(delta.historyKeys);
   for(const k of [...sentInk.keys()])if(!ik.has(k))sentInk.delete(k);for(const k of [...sentHist.keys()])if(!hk.has(k))sentHist.delete(k);
   for(const[k,v]of inkNow)sentInk.set(k,v);for(const[k,,m]of histNow)if(Object.hasOwn(hist,k))sentHist.set(k,m);};
  persistQueue=persistQueue.catch(()=>{}).then(()=>host.persist(delta)).then(sent).catch(e=>{if(!useStore.getState().saveError)useStore.setState({saveError:'保存失败：'+String(e.message)});});return persistQueue;}
 try{localStorage.setItem('cs.v2.teacher',JSON.stringify(value));}catch{if(!s.saveError)useStore.setState({saveError:'浏览器存储已满，请使用桌面版保存课堂'});}return Promise.resolve();
}
useStore.subscribe(()=>{if(ROLE!=='teacher')return;clearTimeout(saveTimer);saveTimer=window.setTimeout(flushStore,600);});
indexGroups(useStore.getState().students);
useStore.subscribe((s,prev)=>{if(s.students!==prev.students)indexGroups(s.students);});
// 自由课堂里切换的学科（教师端或浮层都能切）记下来，下次不绑学生时沿用
if(ROLE==='teacher')useStore.subscribe((s,prev)=>{if(s.subject!==prev.subject&&s.subject!==s.freeSubject&&!s.students.some((x)=>x.id===s.studentId))useStore.setState({freeSubject:s.subject});});
// 板书、课件有改动（写字、开关课件、切换）就算是当前学生的；只是换了学生没动过，内容还算上一位的
const deskSig=(s:State)=>s.pgmMat.id+'|'+s.desk.map(w=>w.id).join(',');
if(ROLE==='teacher')useStore.subscribe((s,prev)=>{if(s.classOf===s.studentId)return;if(s.ink!==prev.ink||deskSig(s)!==deskSig(prev))useStore.setState({classOf:s.studentId});});
// 长黑板滚到离底不到一屏时加长；只由教师窗口改，学生窗口滚动也会经过这里（含左右分屏右侧长黑板）
if(ROLE==='teacher')useStore.subscribe((s,prev)=>{
 if(s.pgm!==prev.pgm||s.pgmMat!==prev.pgmMat){
  if(isLong(s.pgmMat)){const g=grownFor(s.pgmMat,s.pgm.y??0);if(g)queueMicrotask(()=>{const cur=useStore.getState();if(cur.pgmMat.id===g.id)cur.setShared({pgmMat:g});});}
 }
 if(s.splitView!==prev.splitView&&s.splitView?.rightId&&s.splitView.rightView){
  const rw=s.desk.find(w=>w.id===s.splitView!.rightId);
  if(rw&&isLong(rw.mat)){const g=grownFor(rw.mat,s.splitView.rightView.y??0);if(g)queueMicrotask(()=>{const cur=useStore.getState();if(cur.splitView?.rightId===g.id)cur.setShared({desk:cur.desk.map(w=>w.id===g.id?{...w,mat:g}:w)});});}
 }
});
window.addEventListener('pagehide',()=>{void flushStore();});
bus.on(m=>{
 const st=useStore.getState();
 switch(m.t){
 case 'hello':if(ROLE==='teacher')bus.post({t:'snapshot',shared:publicState(st),to:m.from});break;
 case 'snapshot':if(m.to===WINDOW_ID){const p=m.shared as Shared;useStore.setState({...p,ink:ROLE==='teacher'?{...st.ink,...p.ink}:p.ink});}break;
 case 'shared':{const p=Object.fromEntries(Object.entries(m.patch).filter(([k])=>SHARED_KEYS.includes(k as keyof Shared))) as Partial<Shared>;if(p.ink&&ROLE==='teacher')p.ink={...st.ink,...p.ink};useStore.setState(p);break;}
 case 'stroke':st.addStroke(m.key,m.stroke as Stroke,false);break;
 case 'erase':st.erase(m.key,m.ids,false);break;
 case 'clear':st.clearInk(m.key,m.author,false);break;
 case 'edit':{const old=st.ink[m.key]??[];const remove=new Set(m.remove??[]),upsert=new Map(((m.upsert??[]) as Stroke[]).map(s=>[s.id,s]));const touched=new Set([...remove,...upsert.keys()]);const next=old.filter(s=>!remove.has(s.id)||upsert.has(s.id)).map(s=>{const n=upsert.get(s.id);upsert.delete(s.id);return n??s;});next.push(...upsert.values());if(m.order){const rank=new Map(m.order.map((id,i)=>[id,i]));next.sort((a,b)=>(rank.get(a.id)??1e9)-(rank.get(b.id)??1e9));}if(ROLE==='teacher'){const h=history[m.key+'|'+(m.actor??'teacher')]??={undo:[],redo:[]};h.undo.push({before:old.filter(s=>touched.has(s.id)),after:next.filter(s=>touched.has(s.id)),beforeOrder:old.map(s=>s.id),afterOrder:next.map(s=>s.id)});if(h.undo.length>120)h.undo.shift();h.redo=[];}useStore.setState({ink:{...st.ink,[m.key]:next}});break;}
 case 'history':if(ROLE==='teacher')(m.redo?st.redo:st.undo)(m.key,m.actor);break;
 }
});
if(ROLE!=='teacher'){bus.post({t:'hello',from:WINDOW_ID});setTimeout(()=>bus.post({t:'hello',from:WINDOW_ID}),700);}
// 推断出来的学科只在教师窗口里；主进程给其它窗口的快照来自存档，要主动发一次，浮层才不会按物理显示
else if(inferredSubject)setTimeout(()=>useStore.getState().setShared({subject:useStore.getState().subject}),0);
// 0.9.1 之前的存档没有 desk：把黑板和当前画面放进去
if(ROLE==='teacher')setTimeout(()=>{const st=useStore.getState();if(st.desk.some(w=>w.id===BASE)&&st.desk.some(w=>w.id===st.pgmMat.id))return;st.setShared({desk:syncDesk(st.desk,st.pgmMat,st.pgm,st.sim,boardMaterial,defaultView)});},0);

// PPT 分步画面晚到：补进学生画面里开着的这份课件和预监；正在显示的那一页按「已放完」处理
if(ROLE==='teacher')onStepsReady((id,apply)=>{
 const st=useStore.getState(),patch:Partial<Shared>={};
 if(st.pgmMat.id===id){const m=apply(st.pgmMat);patch.pgmMat=m;patch.pgm=settleView(m,st.pgm);}
 if(st.desk.some(w=>w.id===id))patch.desk=st.desk.map(w=>{if(w.id!==id)return w;const m=apply(w.mat);return {...w,mat:m,view:settleView(m,w.view)};});
 if(Object.keys(patch).length)st.setShared(patch);
 const p=st.pvw;if(p&&p.mat.id===id){const m=apply(p.mat);useStore.setState({pvw:{...p,mat:m,view:settleView(m,p.view)}});}
});

// PPT 边转边看后续页逐页推到：各窗口本地无闪烁替换骨架页，不碰 takeAt / pgm / ink（笔迹与正在书写的笔画 100% 保留）
onDocPageReady((sourcePath,idx,apply,allDone)=>{
 const st=useStore.getState();
 const matches=(m:Material|null|undefined)=>!!m&&normalizePath(m.src?.path||m.path||'')===sourcePath;
 const localPatch:Partial<State>={};
 const sharedPatch:Partial<Shared>={};
 if(matches(st.pgmMat)){
  const m=apply(st.pgmMat);
  if(m!==st.pgmMat){localPatch.pgmMat=m;sharedPatch.pgmMat=m;}
 }
 if(st.desk.some(w=>matches(w.mat))){
  let changed=false;
  const nextDesk=st.desk.map(w=>{if(!matches(w.mat))return w;const m=apply(w.mat);if(m!==w.mat)changed=true;return m!==w.mat?{...w,mat:m}:w;});
  if(changed){localPatch.desk=nextDesk;sharedPatch.desk=nextDesk;}
 }
 if(ROLE==='teacher'){
  if(matches(st.reader?.mat)){
   const m=apply(st.reader.mat);
   if(m!==st.reader.mat)localPatch.reader={...st.reader,mat:m};
  }
  if(st.reader?.split&&matches(st.reader.split)){
   const m=apply(st.reader.split);
   if(m!==st.reader.split)localPatch.reader={...(localPatch.reader??st.reader),split:m};
  }
  if(st.pvw&&matches(st.pvw.mat)){
   const m=apply(st.pvw.mat);
   if(m!==st.pvw.mat)localPatch.pvw={...st.pvw,mat:m};
  }
 }
 if(Object.keys(localPatch).length)useStore.setState(localPatch);
 // 当推到当前正在看的页或全部导出完成时，由教师端同步一次 shared 快照到主进程存档，其余帧各窗口已通过 cs:event 同步更新
 if(ROLE==='teacher'&&Object.keys(sharedPatch).length&&(allDone||idx===st.pgm.page))st.setShared(sharedPatch);
});

// ── 翻页：幻灯片模式下逐块前进，跨页自动接续 ─────────────────
export function stepView(mat: Material, v: View, dir: 1 | -1, o: { pages?: boolean } = {}): View {
  if (isLong(mat)) return scrollView(mat, v, dir * SCREEN / 2);
  if (v.fit === 'slides') {
    const n = mat.pages[v.page]?.slides?.length ?? 1;
    let s = v.slide + dir, p = v.page;
    if (s >= n) { if (p + 1 < mat.pages.length) { p++; s = 0; } else s = n - 1; }
    else if (s < 0) { if (p > 0) { p--; s = (mat.pages[p].slides?.length ?? 1) - 1; } else s = 0; }
    return { ...v, page: p, slide: s };
  }
  // PPT 分步：这一页的单击动画还没放完（或往回还没退到开头）就先在页内走一下
  const on = !o.pages && useStore.getState().slideSteps !== false;
  const inPage = stepBuild(mat, v, dir, on);
  if (inPage) return inPage;
  const page = Math.max(0, Math.min(mat.pages.length - 1, v.page + dir));
  const next = { ...v, page, slide: 0, fit: v.fit === 'region' ? 'width' : v.fit, region: undefined } as View;
  return page === v.page ? next : enterPage(mat, next, dir, on);
}

export function addBoardPage() {
  const st = useStore.getState();
  if (st.pgmMat.kind !== 'board' || isLong(st.pgmMat)) return;
  const mat = { ...st.pgmMat, pages: [...st.pgmMat.pages, { w: 1600, h: 900 }], total: st.pgmMat.total + 1 };
  st.setShared({ pgmMat: mat, pgm: { ...st.pgm, page: mat.pages.length - 1 } });
}
