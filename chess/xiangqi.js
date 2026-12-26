/* 象棋练习（v1.0.5）：AI 下棋页内嵌版，由「象棋练习.html」改造而来，规则逻辑未变。
   DOM 作用域限定在 #chess-xiangqi 内，所有 id 带 xq- 前缀；$ / $$ 只在本容器里查找。 */
(function () {
const root = document.getElementById('chess-xiangqi');
const $ = (id) => root.querySelector('#xq-' + id);
const $$ = (sel) => root.querySelectorAll(sel);

/* ================= 基础状态 ================= */
const RED = 1, BLACK = -1;
const K = 1, A = 2, E = 3, H = 4, R = 5, C = 6, P = 7;
const PIECE_CHAR = {
  1: '帅', 2: '仕', 3: '相', 4: '马', 5: '车', 6: '炮', 7: '兵',
  '-1': '将', '-2': '士', '-3': '象', '-4': '马', '-5': '车', '-6': '炮', '-7': '卒'
};
const PIECE_VALUE = [0, 10000, 200, 200, 420, 900, 450, 100];
const MATE = 500000;

// 棋盘：10 行 × 9 列 = 90 格（第 0 行在最上面，是黑方）
const INIT = [
  -5,-4,-3,-2,-1,-2,-3,-4,-5,
   0, 0, 0, 0, 0, 0, 0, 0, 0,
   0,-6, 0, 0, 0, 0, 0,-6, 0,
  -7, 0,-7, 0,-7, 0,-7, 0,-7,
   0, 0, 0, 0, 0, 0, 0, 0, 0,
   0, 0, 0, 0, 0, 0, 0, 0, 0,
   7, 0, 7, 0, 7, 0, 7, 0, 7,
   0, 6, 0, 0, 0, 0, 0, 6, 0,
   0, 0, 0, 0, 0, 0, 0, 0, 0,
   5, 4, 3, 2, 1, 2, 3, 4, 5
];

let bd = Int8Array.from(INIT);
let turn = RED;
let mode = 'ai';
let level = 10;          // 10 初级 / 15 中级 / 20 高级
const humanSide = RED;
const LEVEL_NAME = { 10: 'AI 初级', 15: 'AI 中级', 20: 'AI 高级' };

let selected = -1;
let selMoves = [];
let lastMove = null;
let history = [];
let gameOver = false;
let aiThinking = false;
let inCheck = false;
let moveCount = 0;

/* v1.0.5：和棋 / 长将规则（原来只有将死与困毙，对局可以无限磨下去） */
let 无吃子半回合 = 0;            // 连续未吃子的半回合数
const 自然限着半回合 = 120;      // 60 回合（120 半回合）无吃子 → 判和
let 局面表 = {};                 // 局面键（布局 + 待走方）出现次数；三次重复 → 判和 / 长将判负
let hintMove = null;
let hintRaf = null, hintPhase = 0;

const canvas = $('board');
const ctx = canvas.getContext('2d');
const TOP_PAD = 0; /* 状态条在棋盘上方，画布无需顶部留白 */
let cell = 40, marginX = 22, marginY = 22, canvasW = 360, canvasH = 400;

/* ================= 音效 ================= */
let ac = null, soundOn = true;

function ensureAudio(){
  if (!soundOn) return;
  if (!ac){
    try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch(e){ ac = null; }
  }
  if (ac && ac.state === 'suspended') ac.resume();
}
function tone(freq, dur, delay, type){
  if (!soundOn || !ac) return;
  try{
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type || 'sine';
    o.frequency.value = freq;
    const t0 = ac.currentTime + (delay || 0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.16, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(ac.destination);
    o.start(t0); o.stop(t0 + dur + 0.03);
  }catch(e){}
}
function sCapture(){ tone(300, .09, 0, 'triangle'); tone(560, .12, .05); }

/* ================= 象棋规则引擎 ================= */
const DIRS4 = [[0, 1], [0, -1], [1, 0], [-1, 0]];
const HORSE_MOVES = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const ELE_MOVES = [[2, 2], [2, -2], [-2, 2], [-2, -2]];
const ADV_MOVES = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function genPseudo(b, color){
  const moves = [];
  for (let y = 0; y < 10; y++){
    for (let x = 0; x < 9; x++){
      const from = y * 9 + x;
      const p = b[from];
      if (p === 0) continue;
      const sign = p > 0 ? 1 : -1;
      if (sign !== color) continue;
      const t = p > 0 ? p : -p;

      if (t === K){
        const ymin = color === RED ? 7 : 0, ymax = color === RED ? 9 : 2;
        for (let d = 0; d < 4; d++){
          const nx = x + DIRS4[d][0], ny = y + DIRS4[d][1];
          if (nx < 3 || nx > 5 || ny < ymin || ny > ymax) continue;
          const q = b[ny * 9 + nx];
          if (q === 0 || (q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (ny * 9 + nx));
        }
      } else if (t === A){
        const ymin = color === RED ? 7 : 0, ymax = color === RED ? 9 : 2;
        for (let d = 0; d < 4; d++){
          const nx = x + ADV_MOVES[d][0], ny = y + ADV_MOVES[d][1];
          if (nx < 3 || nx > 5 || ny < ymin || ny > ymax) continue;
          const q = b[ny * 9 + nx];
          if (q === 0 || (q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (ny * 9 + nx));
        }
      } else if (t === E){
        for (let d = 0; d < 4; d++){
          const dx = ELE_MOVES[d][0], dy = ELE_MOVES[d][1];
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx > 8 || ny < 0 || ny > 9) continue;
          if (color === RED ? ny < 5 : ny > 4) continue;           // 相/象不能过河
          if (b[(y + dy / 2) * 9 + (x + dx / 2)] !== 0) continue;   // 塞象眼
          const q = b[ny * 9 + nx];
          if (q === 0 || (q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (ny * 9 + nx));
        }
      } else if (t === H){
        for (let d = 0; d < 8; d++){
          const dx = HORSE_MOVES[d][0], dy = HORSE_MOVES[d][1];
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || nx > 8 || ny < 0 || ny > 9) continue;
          let lx, ly;   // 蹩马腿的位置
          if (dx === 2 || dx === -2){ lx = x + (dx > 0 ? 1 : -1); ly = y; }
          else { lx = x; ly = y + (dy > 0 ? 1 : -1); }
          if (b[ly * 9 + lx] !== 0) continue;
          const q = b[ny * 9 + nx];
          if (q === 0 || (q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (ny * 9 + nx));
        }
      } else if (t === R){
        for (let d = 0; d < 4; d++){
          let nx = x + DIRS4[d][0], ny = y + DIRS4[d][1];
          while (nx >= 0 && nx <= 8 && ny >= 0 && ny <= 9){
            const q = b[ny * 9 + nx];
            if (q === 0){
              moves.push((from << 7) | (ny * 9 + nx));
            } else {
              if ((q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (ny * 9 + nx));
              break;
            }
            nx += DIRS4[d][0]; ny += DIRS4[d][1];
          }
        }
      } else if (t === C){
        for (let d = 0; d < 4; d++){
          let nx = x + DIRS4[d][0], ny = y + DIRS4[d][1];
          let jumped = false;
          while (nx >= 0 && nx <= 8 && ny >= 0 && ny <= 9){
            const q = b[ny * 9 + nx];
            if (!jumped){
              if (q === 0) moves.push((from << 7) | (ny * 9 + nx));
              else jumped = true;
            } else if (q !== 0){
              if ((q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (ny * 9 + nx));
              break;
            }
            nx += DIRS4[d][0]; ny += DIRS4[d][1];
          }
        }
      } else { // 兵 / 卒
        const fy = y + (color === RED ? -1 : 1);
        if (fy >= 0 && fy <= 9){
          const q = b[fy * 9 + x];
          if (q === 0 || (q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (fy * 9 + x));
        }
        const crossed = color === RED ? y <= 4 : y >= 5;
        if (crossed){
          for (const dx of [-1, 1]){
            const nx = x + dx;
            if (nx < 0 || nx > 8) continue;
            const q = b[y * 9 + nx];
            if (q === 0 || (q > 0 ? 1 : -1) === -color) moves.push((from << 7) | (y * 9 + nx));
          }
        }
      }
    }
  }
  return moves;
}

function findKing(b, color){
  const target = color === RED ? 1 : -1;
  for (let i = 0; i < 90; i++) if (b[i] === target) return i;
  return -1;
}

/* 自己的帅/将有没有被攻击（包括将帅照面） */
function isKingSafe(b, color){
  const k = findKing(b, color);
  if (k < 0) return false;
  const kx = k % 9, ky = Math.floor(k / 9);
  const enemy = -color;

  // 车、炮、将帅照面
  for (let d = 0; d < 4; d++){
    const dx = DIRS4[d][0], dy = DIRS4[d][1];
    let x = kx + dx, y = ky + dy, firstFound = false;
    while (x >= 0 && x <= 8 && y >= 0 && y <= 9){
      const p = b[y * 9 + x];
      if (p !== 0){
        if (!firstFound){
          if (p === enemy * R) return false;
          if (p === enemy * K && dx === 0) return false;   // 将帅照面
          firstFound = true;
        } else {
          if (p === enemy * C) return false;               // 炮隔一个棋子打过来
          break;
        }
      }
      x += dx; y += dy;
    }
  }

  // 马的攻击
  for (let d = 0; d < 8; d++){
    const dx = HORSE_MOVES[d][0], dy = HORSE_MOVES[d][1];
    const hx = kx + dx, hy = ky + dy;
    if (hx < 0 || hx > 8 || hy < 0 || hy > 9) continue;
    if (b[hy * 9 + hx] !== enemy * H) continue;
    let lx, ly;
    if (dx === 2 || dx === -2){ lx = hx - (dx > 0 ? 1 : -1); ly = hy; }
    else { lx = hx; ly = hy - (dy > 0 ? 1 : -1); }
    if (b[ly * 9 + lx] === 0) return false;
  }

  // 兵 / 卒的攻击
  if (color === RED){
    if (ky - 1 >= 0 && b[(ky - 1) * 9 + kx] === -7) return false;
    if (ky >= 5){
      if (kx > 0 && b[ky * 9 + kx - 1] === -7) return false;
      if (kx < 8 && b[ky * 9 + kx + 1] === -7) return false;
    }
  } else {
    if (ky + 1 <= 9 && b[(ky + 1) * 9 + kx] === 7) return false;
    if (ky <= 4){
      if (kx > 0 && b[ky * 9 + kx - 1] === 7) return false;
      if (kx < 8 && b[ky * 9 + kx + 1] === 7) return false;
    }
  }
  return true;
}

function legalMoves(b, color){
  const out = [];
  for (const m of genPseudo(b, color)){
    const from = m >> 7, to = m & 127;
    const cap = b[to];
    b[to] = b[from]; b[from] = 0;
    if (isKingSafe(b, color)) out.push(m);
    b[from] = b[to]; b[to] = cap;
  }
  return out;
}

function legalFrom(from, color){
  const out = [];
  for (const m of genPseudo(bd, color)){
    if ((m >> 7) !== from) continue;
    const to = m & 127;
    const cap = bd[to];
    bd[to] = bd[from]; bd[from] = 0;
    if (isKingSafe(bd, color)) out.push(to);
    bd[from] = bd[to]; bd[to] = cap;
  }
  return out;
}

/* ================= 电脑思考（极小极大 + 剪枝） ================= */
function evaluate(b){
  let score = 0;
  for (let i = 0; i < 90; i++){
    const p = b[i];
    if (p === 0) continue;
    const t = p > 0 ? p : -p;
    let v = PIECE_VALUE[t];
    const y = Math.floor(i / 9), x = i % 9;
    if (t === P){
      if (p > 0){
        v += (y <= 4) ? 120 + (4 - y) * 20 : (6 - y) * 8;
      } else {
        v += (y >= 5) ? 120 + (y - 5) * 20 : (y - 3) * 8;
      }
      if (x >= 3 && x <= 5) v += 15;
    } else if (t === H || t === C || t === R){
      v += (4 - Math.abs(x - 4)) * 3;
    }
    score += p > 0 ? v : -v;
  }
  return score;
}

function orderValue(b, m){
  const from = m >> 7, to = m & 127;
  const cap = b[to];
  if (cap === 0) return 0;
  const ct = cap > 0 ? cap : -cap;
  const fp = b[from];
  const ft = fp > 0 ? fp : -fp;
  return 1000000 + PIECE_VALUE[ct] * 10 - PIECE_VALUE[ft];
}

// v1.0.5：搜索超时中断——time budget 到点后不再继续搜（避免单个根着法的完整子树把界面冻住数秒）
const 搜索超时 = '搜索超时';
let 搜索截止 = 0;

function search(b, depth, alpha, beta, color, ply){
  if (搜索截止 && performance.now() > 搜索截止) throw 搜索超时;
  if (depth <= 0) return color * evaluate(b);
  const pseudo = genPseudo(b, color);
  pseudo.sort((a, c) => orderValue(b, c) - orderValue(b, a));
  let best = -Infinity, any = false;
  for (let i = 0; i < pseudo.length; i++){
    const m = pseudo[i];
    const from = m >> 7, to = m & 127;
    const cap = b[to];
    b[to] = b[from]; b[from] = 0;
    if (!isKingSafe(b, color)){ b[from] = b[to]; b[to] = cap; continue; }
    any = true;
    const sc = -search(b, depth - 1, -beta, -alpha, -color, ply + 1);
    b[from] = b[to]; b[to] = cap;
    if (sc > best) best = sc;
    if (best > alpha) alpha = best;
    if (alpha >= beta) break;
  }
  if (!any) return -MATE + ply;   // 无路可走（被将死或困毙）就输了
  return best;
}

function computeAIMove(b, color, lv){
  const t0 = performance.now();
  const legal = legalMoves(b, color);
  if (!legal.length) return null;

  // 初级：有时候随手下一步（v1.0.5：随机率 0.45→0.25，不再动不动白送子）
  if (lv <= 10 && Math.random() < 0.25){
    return legal[Math.floor(Math.random() * legal.length)];
  }

  // v1.0.5：在棋盘副本上搜索——超时抛异常中断时，真实棋盘 bd 不会被改坏
  b = Int8Array.from(b);
  const budget = lv >= 20 ? 1200 : lv >= 15 ? 400 : 100;
  const maxDepth = lv >= 20 ? 5 : lv >= 15 ? 3 : 2;
  搜索截止 = t0 + budget;

  let ranked = null;
  try {
    for (let depth = 1; depth <= maxDepth; depth++){
      const ordered = legal.slice().sort((a, c) => orderValue(b, c) - orderValue(b, a));
      if (ranked && ranked.length){
        const bi = ordered.indexOf(ranked[0].move);
        if (bi > 0){ ordered.splice(bi, 1); ordered.unshift(ranked[0].move); }
      }
      const out = [];
      let alpha = -Infinity, aborted = false;
      for (const m of ordered){
        const from = m >> 7, to = m & 127;
        const cap = b[to];
        b[to] = b[from]; b[from] = 0;
        const sc = -search(b, depth - 1, -Infinity, -alpha, -color, 1);
        b[from] = b[to]; b[to] = cap;
        out.push({ move: m, score: sc });
        if (sc > alpha) alpha = sc;
        if (performance.now() - t0 > budget){ aborted = true; break; }
      }
      out.sort((a, c) => c.score - a.score);
      if (aborted){
        if (!ranked || depth === 1) ranked = out;
        break;
      }
      ranked = out;
      if (performance.now() - t0 > budget) break;
      if (ranked[0].score >= MATE - 100) break;
    }
  } catch (e) {
    if (e !== 搜索超时) throw e;
  } finally {
    搜索截止 = 0;
  }

  if (!ranked || !ranked.length) return legal[0];
  if (lv <= 10){
    const pool = Math.min(3, ranked.length);
    return ranked[Math.floor(Math.random() * pool)].move;
  }
  if (lv <= 15){
    const bestScore = ranked[0].score;
    const pool = ranked.filter(r => r.score >= bestScore - 80).slice(0, 4);
    return pool[Math.floor(Math.random() * pool.length)].move;
  }
  return ranked[0].move;
}

/* ================= 界面绘制 ================= */
const MARKS = [[0,3],[2,3],[4,3],[6,3],[8,3],[1,2],[7,2],[0,6],[2,6],[4,6],[6,6],[8,6],[1,7],[7,7]];

function pxx(x){ return marginX + x * cell; }
function pyy(y){ return TOP_PAD + marginY + y * cell; }

function resizeCanvas(){
  // 与围棋、五子棋一致：按棋盘容器（grid 列宽）量尺寸，容器隐藏时跳过避免算出 0
  const box = $('boardBox');
  const availW = box ? box.clientWidth : 0;
  if (!availW) return;
  const wrapW = Math.min(availW, 520);
  const maxH = Math.max(280, window.innerHeight - 330 - TOP_PAD);
  const c = Math.floor(Math.min(wrapW / 9.1, maxH / 10.1));
  cell = Math.max(24, c);
  marginX = Math.round(cell * 0.55);
  marginY = Math.round(cell * 0.55);
  canvasW = marginX * 2 + 8 * cell;
  canvasH = TOP_PAD + marginY * 2 + 9 * cell;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(canvasW * dpr);
  canvas.height = Math.round(canvasH * dpr);
  canvas.style.width = canvasW + 'px';
  canvas.style.height = canvasH + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function markPath(x, y){
  const cx = pxx(x), cy = pyy(y);
  const gap = cell * 0.09, len = cell * 0.14;
  for (const sx of [-1, 1]){
    for (const sy of [-1, 1]){
      if (x === 0 && sx === -1) continue;
      if (x === 8 && sx === 1) continue;
      const bx = cx + sx * gap, by = cy + sy * gap;
      ctx.moveTo(bx + sx * len, by);
      ctx.lineTo(bx, by);
      ctx.lineTo(bx, by + sy * len);
    }
  }
}

function drawPiece(x, y, p, r){
  const cx = pxx(x), cy = pyy(y);
  const isRed = p > 0;

  // 1) 柔和投影（悬浮感）
  ctx.save();
  ctx.shadowColor = 'rgba(80, 52, 10, .42)';
  ctx.shadowBlur = r * 0.55;
  ctx.shadowOffsetY = r * 0.24;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = isRed ? '#f4e0d8' : '#dfe3ea';
  ctx.fill();
  ctx.restore();

  // 2) 玻璃质感主体（左上亮、右下透出颜色）
  const g = ctx.createRadialGradient(cx - r * 0.36, cy - r * 0.46, r * 0.06, cx, cy, r * 1.1);
  if (isRed){
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.4, '#fff4ef');
    g.addColorStop(0.76, '#fbd9cf');
    g.addColorStop(1, '#e6a99c');
  } else {
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.4, '#f3f6fb');
    g.addColorStop(0.76, '#d2dbea');
    g.addColorStop(1, '#9aa8bc');
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();

  // 3) 玻璃边缘高光（上亮下暗）
  const rim = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  rim.addColorStop(0, 'rgba(255,255,255,.98)');
  rim.addColorStop(0.45, 'rgba(255,255,255,.4)');
  rim.addColorStop(1, 'rgba(120, 90, 50, .45)');
  ctx.lineWidth = Math.max(1.2, r * 0.085);
  ctx.strokeStyle = rim;
  ctx.stroke();

  // 4) 内圈细环（红 / 黑区分）
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.80, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(1, r * 0.052);
  ctx.strokeStyle = isRed ? 'rgba(198, 48, 36, .58)' : 'rgba(44, 54, 74, .58)';
  ctx.stroke();

  // 5) 顶部玻璃反光
  const hl = ctx.createLinearGradient(cx, cy - r * 0.86, cx, cy + r * 0.05);
  hl.addColorStop(0, 'rgba(255,255,255,.95)');
  hl.addColorStop(0.55, 'rgba(255,255,255,.35)');
  hl.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.beginPath();
  ctx.ellipse(cx, cy - r * 0.33, r * 0.6, r * 0.42, 0, 0, Math.PI * 2);
  ctx.fillStyle = hl;
  ctx.fill();

  // 6) 棋子文字
  ctx.save();
  ctx.fillStyle = isRed ? '#d3271d' : '#1d2531';
  ctx.shadowColor = isRed ? 'rgba(120, 20, 10, .25)' : 'rgba(0, 0, 0, .25)';
  ctx.shadowBlur = r * 0.06;
  ctx.shadowOffsetY = r * 0.035;
  ctx.font = `700 ${Math.round(cell * 0.44)}px "KaiTi","STKaiti","Kaiti SC","PingFang SC","Noto Serif CJK SC","Microsoft YaHei",serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(PIECE_CHAR[p], cx, cy + cell * 0.022);
  ctx.restore();
}

function draw(){
  ctx.clearRect(0, 0, canvasW, canvasH);

  // 棋盘格线
  ctx.strokeStyle = '#7a5a2e';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  for (let y = 0; y < 10; y++){
    ctx.moveTo(pxx(0), pyy(y)); ctx.lineTo(pxx(8), pyy(y));
  }
  for (let x = 0; x < 9; x++){
    if (x === 0 || x === 8){
      ctx.moveTo(pxx(x), pyy(0)); ctx.lineTo(pxx(x), pyy(9));
    } else {
      ctx.moveTo(pxx(x), pyy(0)); ctx.lineTo(pxx(x), pyy(4));
      ctx.moveTo(pxx(x), pyy(5)); ctx.lineTo(pxx(x), pyy(9));
    }
  }
  ctx.stroke();

  // 外框
  ctx.lineWidth = 2.2;
  ctx.strokeRect(pxx(0) - 0.5, pyy(0) - 0.5, pxx(8) - pxx(0) + 1, pyy(9) - pyy(0) + 1);

  // 九宫斜线
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(pxx(3), pyy(0)); ctx.lineTo(pxx(5), pyy(2));
  ctx.moveTo(pxx(5), pyy(0)); ctx.lineTo(pxx(3), pyy(2));
  ctx.moveTo(pxx(3), pyy(7)); ctx.lineTo(pxx(5), pyy(9));
  ctx.moveTo(pxx(5), pyy(7)); ctx.lineTo(pxx(3), pyy(9));
  ctx.stroke();

  // 炮位、兵位的小标记
  ctx.beginPath();
  for (const [mx, my] of MARKS) markPath(mx, my);
  ctx.stroke();

  // 楚河汉界
  ctx.fillStyle = 'rgba(122,90,46,.72)';
  ctx.font = `bold ${Math.round(cell * 0.5)}px "KaiTi","STKaiti","Kaiti SC","PingFang SC","Microsoft YaHei",serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const ry = (pyy(4) + pyy(5)) / 2;
  ctx.fillText('楚  河', pxx(2), ry);
  ctx.fillText('汉  界', pxx(6), ry);

  // 棋子
  const r = cell * 0.43;
  for (let i = 0; i < 90; i++){
    if (bd[i] === 0) continue;
    drawPiece(i % 9, Math.floor(i / 9), bd[i], r);
  }

  // 被将军的帅/将
  if (inCheck && !gameOver){
    const kp = findKing(bd, turn);
    if (kp >= 0){
      ctx.beginPath(); ctx.arc(pxx(kp % 9), pyy(Math.floor(kp / 9)), r + 5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(220,50,40,.9)'; ctx.lineWidth = 3.5; ctx.stroke();
    }
  }

  // 最后一手
  if (lastMove && !gameOver && bd[lastMove.to] !== 0){
    ctx.beginPath();
    ctx.arc(pxx(lastMove.to % 9), pyy(Math.floor(lastMove.to / 9)), r + 4, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(232,161,92,.85)'; ctx.lineWidth = 2.5; ctx.stroke();
  }

  // 选中的棋子与可走位置
  if (selected >= 0){
    ctx.beginPath();
    ctx.arc(pxx(selected % 9), pyy(Math.floor(selected / 9)), r + 3, 0, Math.PI * 2);
    ctx.strokeStyle = '#e8a15c'; ctx.lineWidth = 3.5; ctx.stroke();
    for (const to of selMoves){
      const tx = to % 9, ty = Math.floor(to / 9);
      if (bd[to] === 0){
        ctx.beginPath();
        ctx.arc(pxx(tx), pyy(ty), Math.max(4, cell * 0.13), 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(74,124,89,.78)'; ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(pxx(tx), pyy(ty), r + 3, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(74,124,89,.92)'; ctx.lineWidth = 3.5; ctx.stroke();
      }
    }
  }

  // 提示闪烁
  if (hintMove){
    const a = 0.4 + 0.5 * Math.abs(Math.sin(hintPhase));
    for (const idx of [hintMove.from, hintMove.to]){
      ctx.beginPath();
      ctx.arc(pxx(idx % 9), pyy(Math.floor(idx / 9)), r + 5 + Math.sin(hintPhase) * 1.5, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(74,124,89,${a})`; ctx.lineWidth = 4; ctx.stroke();
    }
  }
}

/* ================= 流程控制 ================= */
function setMsg(t){ $('msg').textContent = t || ''; }

function refreshUI(){
  const sr = $('sideRed'), sb = $('sideBlack');
  if (mode === 'ai'){
    sr.textContent = '🔴 你';
    sb.textContent = '⚫ 电脑';
  } else {
    sr.textContent = '🔴';
    sb.textContent = '⚫';
  }
  sr.classList.toggle('active', !gameOver && turn === RED);
  sb.classList.toggle('active', !gameOver && turn === BLACK);
  const tt = $('turnText');
  tt.classList.remove('mine', 'thinking', 'over');
  if (gameOver){
    tt.textContent = '对局结束'; tt.classList.add('over');
  } else if (aiThinking){
    tt.textContent = '电脑在想…'; tt.classList.add('thinking');
  } else if (mode === 'ai'){
    if (turn === humanSide){ tt.textContent = '轮到你啦'; tt.classList.add('mine'); }
    else { tt.textContent = '电脑在想…'; tt.classList.add('thinking'); }
  } else {
    tt.textContent = turn === RED ? '该红棋下' : '该黑棋下';
  }
  draw();
}

function saveState(){
  history.push({
    bd: bd.slice(), turn, gameOver, moveCount, inCheck,
    lastMove: lastMove ? { ...lastMove } : null,
    无吃子半回合
  });
}
function restoreState(){
  const h = history.pop();
  bd = h.bd.slice();
  turn = h.turn; gameOver = h.gameOver; moveCount = h.moveCount; inCheck = h.inCheck;
  lastMove = h.lastMove;
  无吃子半回合 = h.无吃子半回合 || 0;
}

function newGame(){
  bd = Int8Array.from(INIT);
  turn = RED;
  selected = -1; selMoves = [];
  lastMove = null;
  history = [];
  gameOver = false;
  aiThinking = false;
  inCheck = false;
  moveCount = 0;
  无吃子半回合 = 0;
  局面表 = {};
  hintMove = null;
  stopHintAnim();
  $('mask').classList.remove('show');
  $('confirmMask').classList.remove('show');
  setMsg('');
  refreshUI();
}

function doMove(from, to){
  saveState();
  const cap = bd[to];
  bd[to] = bd[from];
  bd[from] = 0;
  lastMove = { from, to };
  moveCount++;
  selected = -1; selMoves = [];
  hintMove = null;
  stopHintAnim();
  if (cap !== 0){
    ensureAudio(); sCapture();
    无吃子半回合 = 0;            // v1.0.5：吃子，自然限着重计
  } else {
    无吃子半回合++;
  }
  turn = -turn;
  inCheck = !isKingSafe(bd, turn);
  const nextMoves = legalMoves(bd, turn);
  if (nextMoves.length === 0){
    endGame(-turn);
    return true;
  }
  // v1.0.5：三次重复局面 → 被将军期间重复判“长将负”，否则判和
  const 局面键 = bd.join(',') + '|' + turn;
  局面表[局面键] = (局面表[局面键] || 0) + 1;
  if (局面表[局面键] >= 3){
    if (inCheck) endGame(turn, '对方长将形成循环，长将方判负');
    else endGame(0, '同一局面出现三次，判和');
    return true;
  }
  // v1.0.5：60 回合（120 半回合）没有吃子 → 判和
  if (无吃子半回合 >= 自然限着半回合){
    endGame(0, '60 回合没有吃子，判和');
    return true;
  }
  if (inCheck){
    setMsg(mode === 'ai' && turn === humanSide ? '将军！快保护你的帅～' : '将军！' + (turn === RED ? '红棋' : '黑棋') + '要小心啦');
  } else {
    setMsg('');
  }
  refreshUI();
  return false;
}

function humanMove(from, to){
  const ended = doMove(from, to);
  if (!ended && mode === 'ai' && turn !== humanSide){
    aiThinking = true;
    refreshUI();
    setTimeout(aiPlay, 380);
  }
}

function aiPlay(){
  if (gameOver || mode !== 'ai' || turn === humanSide){ aiThinking = false; refreshUI(); return; }
  try{
    const m = computeAIMove(bd, turn, level);
    aiThinking = false;
    if (m === null){ endGame(humanSide); refreshUI(); return; }
    doMove(m >> 7, m & 127);
  }catch(e){
    console.error('电脑走棋出错：', e);
    aiThinking = false;
    refreshUI();
  }
}

function endGame(winner, 原因){
  gameOver = true;
  aiThinking = false;
  stopHintAnim();
  hintMove = null;
  setMsg('');
  const title = $('resultTitle');
  const sub = $('resultSub');
  const info = $('resultInfo');
  if (winner === 0){
    // v1.0.5：平局（重复局面 / 自然限着）
    title.textContent = '平局！';
    sub.textContent = 原因 || '双方都没有办法将死对方。';
  } else if (mode === 'ai'){
    if (winner === humanSide){
      title.textContent = '你赢啦！';
      sub.textContent = 原因 || '把电脑将死啦，太厉害了！';
    } else {
      title.textContent = '电脑赢啦';
      sub.textContent = 原因 || '再来一次，肯定能赢它。';
    }
  } else {
    title.textContent = winner === RED ? '红棋赢啦！' : '黑棋赢啦！';
    sub.textContent = 原因 || ((winner === RED ? '红棋' : '黑棋') + '把对方将死啦，获得胜利！');
  }
  info.textContent = '这一局一共走了 ' + moveCount + ' 步棋。';
  $('mask').classList.add('show');
  refreshUI();
}

function undo(){
  if (aiThinking) return;
  if (!history.length){ setMsg('还没有可以悔的棋哦'); return; }
  restoreState();
  if (mode === 'ai'){
    while (history.length && turn !== humanSide) restoreState();
  }
  gameOver = false;
  selected = -1; selMoves = [];
  hintMove = null; stopHintAnim();
  // v1.0.5：悔棋后重复局面计数清零，当前局面记 1 次（避免残余计数导致提前判和）
  局面表 = {};
  局面表[bd.join(',') + '|' + turn] = 1;
  $('mask').classList.remove('show');
  setMsg('已经退回上一步啦');
  refreshUI();
}

function showHint(){
  if (gameOver){ setMsg('这一局已经结束啦'); return; }
  if (aiThinking) return;
  if (mode === 'ai' && turn !== humanSide) return;
  try{
    const m = computeAIMove(bd, turn, 20);
    if (m === null) return;
    hintMove = { from: m >> 7, to: m & 127 };
    setMsg('试试看闪绿圈的两颗棋子～');
    startHintAnim();
  }catch(e){
    console.error('提示出错：', e);
  }
}

function startHintAnim(){
  stopHintAnim();
  hintPhase = 0;
  const loop = () => {
    if (!hintMove){ hintRaf = null; return; }
    hintPhase += 0.14;
    draw();
    hintRaf = requestAnimationFrame(loop);
  };
  hintRaf = requestAnimationFrame(loop);
}
function stopHintAnim(){
  if (hintRaf){ cancelAnimationFrame(hintRaf); hintRaf = null; }
}

/* ================= 点击与按钮 ================= */
function onCellClick(x, y){
  if (gameOver) return;
  if (aiThinking){ setMsg('等电脑想一下下～'); return; }
  if (mode === 'ai' && turn !== humanSide) return;
  const idx = y * 9 + x;
  const p = bd[idx];
  ensureAudio();

  if (selected >= 0 && selMoves.includes(idx)){
    const from = selected;
    selected = -1; selMoves = [];
    humanMove(from, idx);
    return;
  }
  const own = p !== 0 && ((p > 0 ? 1 : -1) === turn);
  if (own){
    // v1.0.5：再点一次已选中的棋子 = 取消选中
    if (selected === idx){
      selected = -1; selMoves = [];
      setMsg(''); draw(); return;
    }
    selected = idx;
    selMoves = legalFrom(idx, turn);
    hintMove = null; stopHintAnim();
    setMsg('');
    draw();
    return;
  }
  if (selected >= 0){
    setMsg('这里走不了哦，走绿点的地方～');
  } else if (p !== 0){
    setMsg('现在轮到' + (turn === RED ? '红棋' : '黑棋') + '走，先点自己的棋子');
  }
}

canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
  const x = Math.round((cx - marginX) / cell);
  const y = Math.round((cy - TOP_PAD - marginY) / cell);
  if (x < 0 || x > 8 || y < 0 || y > 9) return;
  const dx = cx - pxx(x), dy = cy - pyy(y);
  if (Math.sqrt(dx * dx + dy * dy) > cell * 0.58) return;
  onCellClick(x, y);
});

$('playSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || aiThinking) return;
  $$('#xq-playSeg button').forEach(b => b.classList.remove('on'));
  btn.classList.add('on');
  const newMode = btn.dataset.mode;
  const newLevel = parseInt(btn.dataset.level, 10);
  const needReset = newMode !== mode || (newMode === 'ai' && newLevel !== level);
  mode = newMode;
  level = newLevel;
  if (needReset){
    newGame();
    setMsg(mode === 'ai' ? ('已切换到 ' + LEVEL_NAME[level] + '，重新开始一局') : '已切换到双人模式，重新开始一局');
  }
});

$('btnHint').addEventListener('click', () => { ensureAudio(); showHint(); });
$('btnUndo').addEventListener('click', () => { ensureAudio(); undo(); });
$('btnRestart').addEventListener('click', () => {
  if (aiThinking) return;
  $('confirmMask').classList.add('show');
});
$('btnKeepGoing').addEventListener('click', () => {
  $('confirmMask').classList.remove('show');
});
$('btnConfirmRestart').addEventListener('click', () => {
  $('confirmMask').classList.remove('show');
  newGame();
});
$('btnAgain').addEventListener('click', () => newGame());
$('btnSound').addEventListener('click', () => {
  soundOn = !soundOn;
  $('btnSound').classList.toggle('muted', !soundOn);
  if (soundOn){ ensureAudio(); sCapture(); }
});


window.addEventListener('resize', () => {
  const page = document.getElementById('page-go');
  const pane = document.getElementById('chess-xiangqi');
  if (page && page.classList.contains('active') && pane && !pane.hidden){ resizeCanvas(); draw(); }
});

/* ================= 启动 ================= */
/* 进入页面时才初始化：容器隐藏时量不到宽度，画布尺寸要等可见后再算 */
let 已初始化 = false;
function 进入象棋页面(){
  const pane = document.getElementById('chess-xiangqi');
  if (pane && pane.hidden) return;
  if (!已初始化){ 已初始化 = true; newGame(); }
  resizeCanvas();
  draw();
}
window.象棋进入页面 = 进入象棋页面;

})();
