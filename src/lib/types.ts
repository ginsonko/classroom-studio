// ── 课件与页面 ─────────────────────────────────────────────
export type Kind =
  | 'board' | 'pdf' | 'word' | 'slides' | 'image' | 'video' | 'audio'
  | 'html' | 'flash' | 'archive' | 'sim';

import type { PhysObj, Scene } from '../physics/model';
export type { PhysObj, Scene };

/** 原文件来源（真机课件）。path 为绝对路径，正斜杠。 */
export interface DocSource {
  path: string;                       // 原文件（只读，不改动）
  render: 'pdf' | 'images' | 'image' | 'video' | 'html' | 'none';
  pdf?: string;                       // render=pdf 时实际渲染的 PDF（原文件或转换缓存）
  status?: 'ready' | 'converting' | 'error';
  error?: string;
}

/** 一页的几何：宽高比 + 页内的幻灯片区块（归一化 [x,y,w,h]） */
export interface PageInfo {
  src?: string;              // 图片 URL（样稿 / 图片 / PPT 导出的幻灯片图）
  doc?: { pdf: string; index: number };   // 用 pdf.js 渲染 pdf 的第 index 页（0 起）
  w: number; h: number;
  pending?: boolean;         // PPT 边转边看：该页尚在后台导出中，先按真实宽高比展示温和骨架，导出完秒出图
  slides?: number[][];
  /** PPT 分步：按 clicks 下翻页笔才放完这一页；steps 是中间画面（没有 src / doc 的就是整页原图） */
  clicks?: number;
  steps?: StepFrame[];
}

/** PPT 分步的一帧：按了 click 下之后显示；同一下里的后几帧等 wait 毫秒自动接着出 */
export interface StepFrame {
  click: number;
  wait: number;
  src?: string;
  doc?: { pdf: string; index: number };
}

export interface Material {
  id: string;
  kind: Kind;
  title: string;
  path?: string;          // 资料库内相对路径（样稿）
  pages: PageInfo[];      // 黑板也有页
  long?: boolean;         // 长黑板（kind = 'board'）：只有一页，往下滚、写到底自动加长
  total: number;          // 文件真实总页数（样稿只渲染了前几页）
  pairId?: string;        // 自动配对的答案 / 原卷
  pairRole?: 'question' | 'answer';
  answerPages?: number[];   // 答案页（0 起）：学生端默认遮住，老师揭晓后才显示
  answerAuto?: boolean;     // answerPages 来自关键词自动识别（老师可改）
  answerFrom?: Record<number, number>;   // 页 → 答案从页面多高处开始（0~1）；没有则整页遮住
  answerSegs?: Record<number, [number, number][]>;   // 页 → 只遮这几段 [上沿, 下沿]（优先于 answerFrom）
  src?: DocSource;
  scene?: Scene;          // kind = 'sim'
  s3d?: import('../scene3d/spec').S3DSpec;   // kind = 'sim' 的立体演示规格（scene 只留时长 / 参数给共享时钟用）
}

/** 老师确认过的答案页标记（按文件路径记住） */
export interface AnswerMark { pages: number[]; from?: Record<number, number>; segs?: Record<number, [number, number][]> }

/** 展示方式：整页、按宽、幻灯片切分、框选区域 */
export type FitMode = 'page' | 'width' | 'slides' | 'region';

export interface View {
  materialId: string;
  page: number;           // 0 起
  slide: number;          // slides 模式下的块序号
  fit: FitMode;
  region?: [number, number, number, number]; // 归一化区域（相对页面）
  zoom: number;
  y?: number;             // 长黑板：画面上沿在页面里的位置（按页宽计，和笔迹坐标同单位）
  build?: [number, number]; // PPT 分步：[页, 已按几下]；页对不上（换页、跳页）就是从这一页开头放
}

/**
 * 学生画面里「打开着」的一项（黑板 / 文档 / 演示），各自记住页码。
 * max：占满画面（像标签页，切回来还在原来那页）；normal：浮在黑板上的窗口；min：只收在侧边切换栏里。
 * 正在操作的那一项就是 pgm / pgmMat，desk 里它的 mat / view 以 pgm 为准。
 */
export interface DeskWin {
  id: string;
  mat: Material;
  view: View;
  rect: [number, number, number, number];   // 浮动窗口位置（相对学生画面 0~1）
  mode: 'max' | 'normal' | 'min';
  prev?: 'max' | 'normal';                   // 收起前的样子，点开时恢复
  z: number;                                 // 叠放次序
  at: number;                                // 最近使用时间（超过上限时先关最久没用的）
  sim?: unknown;                             // 演示的播放状态（切走时保存）
}

/** 学生界面简洁快速的左右分屏状态（教师监看端与学生窗口实时同步） */
export interface SplitView {
  kind: 'board' | 'dual' | 'same';          // board=课件+黑板；dual=双课件并排；same=同课件双页对照
  ratio: number;                            // 左屏宽度比例（0.25 ~ 0.75，默认 0.5）
  rightId?: string;                         // 右屏课件/黑板 ID（same 模式下与左屏课件相同）
  rightView?: View;                         // 右屏独立视图（独立页码、缩放、长黑板位置等）
  activeSide: 'left' | 'right';             // 当前操作与书写聚焦侧
}

// ── 笔迹 ──────────────────────────────────────────────────
export type Tool =
  | 'pointer' | 'pen' | 'marker' | 'highlighter' | 'eraser' | 'lasso'
  | 'line' | 'arrow' | 'darrow' | 'curve' | 'dashed'
  | 'rect' | 'ellipse' | 'triangle'
  | 'force' | 'axes' | 'text' | 'poly' | 'laser' | 'spotlight' | 'curtain'
  | 'select'   // 点选物理对象 / 笔迹：移动、旋转、缩放、改属性
  | 'obj'      // 放置物理对象（种类见 store.objKind）
  | 'image';   // 贴在板面上的图片（粘贴的截图）；pts 存外接矩形两角，img 是图片地址

export type Author = 'teacher' | 'student' | 'ai';

/**
 * 笔迹坐标锚定在页面上：x ∈ [0,1] 以页宽为单位，y 以页宽为单位（0..h/w）。
 * 这样任意窗口尺寸、任意页面比例下都不变形。
 */
export interface Stroke {
  id: string;
  tool: Tool;
  color: string;           // 语义色 token 或 #hex
  size: number;            // 以页宽的 1/1000 为单位
  pts: number[];           // x, y, pressure 三元组
  text?: string;           // 文字 / 力的符号；公式时是一行纯文本读法（公式画不出来时显示）
  tex?: string;            // tool = 'text'：LaTeX 公式；pts 存外接矩形两角 [x0,y0,.5,x1,y1,.5]
  author: Author;
  layer?: 'public' | 'private'; // private：只在教师端显示
  obj?: PhysObj;           // tool = 'obj'：物理对象；pts 存外接矩形两角 [x0,y0,.5,x1,y1,.5] 供命中 / 套索
  img?: string;            // tool = 'image'：图片地址（lesson:// 或 data:）
  rot?: number;            // tool = 'image'：绕图片中心旋转的弧度；pts 仍是没旋转时的外接矩形
  flip?: boolean;          // tool = 'image'：左右镜像（先镜像再旋转）
  tint?: boolean;          // tool = 'image'：单色线稿（插件图形），深色黑板上按粉笔色重新着色
  shape?: 'plain';         // tool = 'triangle'：普通三角形（非物理学科），缺省是带地面阴影线的斜面
  // tool = 'ellipse' 的圆（1.9.0 起，全部可选、老笔迹没有这些字段照常画）：pts 仍是外接矩形两角
  circleMode?: 'box' | 'center' | 'tangent';   // 画的时候用的方式：外接框 / 圆心定圆 / 切点找圆（只作记录，画法只看 pts）
  showCenter?: boolean;    // 标出圆心 O（有 arc 时同时画到两端的半径虚线）
  arc?: [number, number];  // 只画一段圆弧：起止角（度，0° 向右、逆时针为正，和课本一致）
  plot?: { expr: string; x0: number; x1: number; y0: number; y1: number; xl: string; yl: string; shade?: [number, number] };
}

// ── 学生 / 课表 ───────────────────────────────────────────
export interface Student {
  archived?: boolean;
  id: string;
  name: string;
  grade: string;
  hue: number;             // 头像与课表颜色
  textbook: string;
  subject?: string;        // 学科包 id（physics / math / j-math / p-chinese …），缺省为高中物理
  folder?: string;
  tags: string[];
  lessons: number;
  lastTopic: string;
  lastAt: string;          // ISO
  /** 有值 = 班组（一对二 / 小组课 / 班课）：课表、上课绑定、录像都按它，作答和课后总结落到 members 每个人 */
  kind?: GroupKind;
  members?: string[];
}
export type GroupKind = 'pair' | 'small' | 'class';

export interface LessonSlot {
  /** 仅跳过这些日期，保留循环课表。 */
  skipDates?: string[];
  date?: string;
  id: string;
  studentId: string;
  day: number;             // 0=周一
  start: number;           // 小时（小数）
  len: number;             // 小时
  topic: string;
  repeat?: boolean;
}

export interface LessonRecord {
  id: string;
  studentId: string;
  date: string;
  minutes: number;
  topic: string;
  items: { title: string; detail: string; at: string }[];
  note: string;
  homework?: string;
  video: string;
}

export type ChapterState = 'none' | 'learning' | 'done' | 'weak';
