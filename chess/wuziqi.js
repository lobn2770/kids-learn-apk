/* 五子棋练习（v1.0.5）：AI 下棋页内嵌版，由「五子棋练习.html」改造而来，逻辑未变。
   DOM 作用域限定在 #chess-wuziqi 内，所有 id 带 wz- 前缀；$ / $$ 只在本容器里查找。 */
(function () {
const root = document.getElementById('chess-wuziqi');
const $ = (id) => root.querySelector('#wz-' + id);
const $$ = (sel) => root.querySelectorAll(sel);

/* ================= 基础状态 ================= */
const BLACK = 1, WHITE = 2;
const DIRS = [[1, 0], [0, 1], [1, 1], [1, -1]];
const WIN_SCORE = 3000000;                 // 成五的分数（远超其他）
const WINDOW_SCORE = [0, 1, 12, 150, 2500, 5000000];  // 一条 5 格线里，有 0~5 颗自己的子

function detectSize(){
  const ua = navigator.userAgent || '';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const touchPoints = navigator.maxTouchPoints || 0;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);

  const isPhone = /iPhone|iPod|Android.*Mobile|Mobile.*Android|HarmonyOS|Phone|Windows Phone/i.test(ua);
  const isPad = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua)
             || (touchPoints > 1 && !isPhone && shortSide >= 600);

  if (isPhone) return 9;
  if (isPad) return 15;
  if (coarse && shortSide < 560) return 9;
  return 15;
}

let N = detectSize();
let board = [];
let turn = BLACK;
let history = [];
let lastMove = null;
let winCells = null;
let gameOver = false;
let aiThinking = false;
let hintPoint = null;
let hintRaf = null, hintPhase = 0;

let mode = 'ai';
let level = 10;          // 10 初级 / 15 中级 / 20 高级
let humanSide = BLACK;
const LEVEL_NAME = { 10: 'AI 初级', 15: 'AI 中级', 20: 'AI 高级' };

const canvas = $('board');
const ctx = canvas.getContext('2d');
let cell = 36, margin = 26, canvasSize = 0;
const TOP_PAD = 0; /* 状态条在棋盘上方，画布无需顶部留白 */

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
function sMove(){ tone(520, .07, 0, 'triangle'); }
function sWin(){ tone(660, .16, 0); tone(880, .16, .13); tone(1180, .22, .26); }
function sLose(){ tone(330, .22, 0); tone(260, .26, .16); }

/* ================= 棋盘与规则 ================= */
function newBoard(){
  board = [];
  for (let y = 0; y < N; y++) board.push(new Array(N).fill(0));
  turn = BLACK;
  history = [];
  lastMove = null;
  winCells = null;
  gameOver = false;
  aiThinking = false;
  hintPoint = null;
  stopHintAnim();
  $('mask').classList.remove('show');
  $('confirmMask').classList.remove('show');
  setMsg('');
  refreshUI();
}

function inb(x, y){ return x >= 0 && x < N && y >= 0 && y < N; }

/* 一条 5 格窗口里没有对方棋子时，按自己棋子数量打分 */
function evaluatePoint(b, x, y, color){
  const opp = 3 - color;
  let score = 0;
  for (const [dx, dy] of DIRS){
    for (let s = -4; s <= 0; s++){
      let mine = 0, ok = true;
      for (let i = 0; i < 5; i++){
        const nx = x + (s + i) * dx, ny = y + (s + i) * dy;
        if (nx < 0 || nx >= N || ny < 0 || ny >= N){ ok = false; break; }
        const v = b[ny][nx];
        if (v === opp){ ok = false; break; }
        if (v === color) mine++;
      }
      if (ok) score += WINDOW_SCORE[mine];
    }
  }
  return score;
}

/* 已经下了子的格子周围 2 格内的空点，才算候选点 */
function candidates(b){
  const seen = new Set();
  let any = false;
  for (let y = 0; y < N; y++){
    for (let x = 0; x < N; x++){
      if (b[y][x] !== 0){
        any = true;
        for (let dy = -2; dy <= 2; dy++){
          for (let dx = -2; dx <= 2; dx++){
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && nx < N && ny >= 0 && ny < N && b[ny][nx] === 0) seen.add(ny * N + nx);
          }
        }
      }
    }
  }
  if (!any) return [[Math.floor(N / 2), Math.floor(N / 2)]];
  const out = [];
  for (const k of seen) out.push([k % N, Math.floor(k / N)]);
  return out;
}

/* 返回 { my: 我下这里的进攻分, blk: 对方下这里的进攻分 } */
function scoreCandidate(b, x, y, color){
  const opp = 3 - color;
  b[y][x] = color;
  const my = evaluatePoint(b, x, y, color);
  b[y][x] = opp;
  const blk = evaluatePoint(b, x, y, opp);
  b[y][x] = 0;
  return { my, blk };
}

/* v1.0.5：在 b 上 (x,y) 放 color 后是否连成五颗（供高级找“双杀点”用） */
function 成五了吗(b, x, y, color){
  for (const [dx, dy] of DIRS){
    let n = 1;
    for (const s of [1, -1]){
      let cx = x + dx * s, cy = y + dy * s;
      while (cx >= 0 && cx < N && cy >= 0 && cy < N && b[cy][cx] === color){ n++; cx += dx * s; cy += dy * s; }
    }
    if (n >= 5) return true;
  }
  return false;
}

/* ================= 电脑下棋 ================= */
function aiPick(color, lvOverride){
  const L = lvOverride || level;
  const opp = 3 - color;
  const cands = candidates(board);
  if (!cands.length) return null;

  // 初级：有时候随便下（v1.0.5：随机率 0.35→0.30，堵的权重 0.35→0.5；不再对“必输棋”抽签漏堵）
  if (L <= 10 && Math.random() < 0.30){
    const p = cands[Math.floor(Math.random() * cands.length)];
    return { x: p[0], y: p[1] };
  }

  const scored = cands.map(([x, y]) => {
    const s = scoreCandidate(board, x, y, color);
    let total;
    if (L <= 10) total = s.my + s.blk * 0.5 + Math.random() * 50;
    else if (L <= 15) total = s.my + s.blk * 0.8 + Math.random() * 20;
    else total = s.my * 1.1 + s.blk * 0.8;
    return { x, y, total, my: s.my, blk: s.blk };
  });
  scored.sort((a, b) => b.total - a.total);

  // 能连成五颗，直接赢；对方下一手就能赢，必须堵（三档都必堵）
  for (const m of scored) if (m.my >= WIN_SCORE) return m;
  for (const m of scored) if (m.blk >= WIN_SCORE) return m;

  if (L <= 10){
    const pool = Math.min(5, scored.length);
    return scored[Math.floor(Math.random() * pool)];
  }
  if (L <= 15){
    const pool = Math.min(2, scored.length);
    return scored[Math.floor(Math.random() * pool)];
  }

  // 高级（v1.0.5 升级二）：先找“做杀”点——
  // 我下完后同时在 ≥2 个空点都能成五（活四 / 双四），对手最多堵一个，下一手必胜。
  // 这是打破“双方都会堵 → 满盘和棋”的关键：只有双威胁才防不住。
  {
    const 试杀 = scored.slice(0, 14);
    for (const m of 试杀){
      board[m.y][m.x] = color;
      let 杀点 = 0;
      for (const [cx, cy] of candidates(board)){
        board[cy][cx] = color;
        if (成五了吗(board, cx, cy, color)) 杀点++;
        board[cy][cx] = 0;
        if (杀点 >= 2) break;
      }
      board[m.y][m.x] = 0;
      if (杀点 >= 2) return m;
    }
  }

  // 高级（v1.0.5 升级）：对前 6 个候选做三层判断——
  // 「我下这 → 对手最佳回应 → 我下一手还能拿多少」，并按威胁等级非线性惩罚。
  // 原实现只看对手一步能占多少便宜，且惩罚过重（-0.85），导致高级只会堵、进攻不足，大量和棋。
  const top = scored.slice(0, 6);
  let best = top[0], bestVal = -Infinity;
  for (const m of top){
    board[m.y][m.x] = color;
    // 对手最佳回应：进攻 + 顺便压我
    let oppBest = 0, oppMove = null;
    for (const [cx, cy] of candidates(board)){
      const sc = scoreCandidate(board, cx, cy, opp);
      const v = sc.my + sc.blk * 0.5;
      if (v > oppBest){ oppBest = v; oppMove = [cx, cy]; }
    }
    // 我下一手还能拿到的最大进攻分
    let myNext = 0;
    if (oppMove){
      board[oppMove[1]][oppMove[0]] = opp;
      for (const [cx, cy] of candidates(board)){
        const sc = scoreCandidate(board, cx, cy, color);
        if (sc.my > myNext) myNext = sc.my;
      }
      board[oppMove[1]][oppMove[0]] = 0;
    }
    board[m.y][m.x] = 0;
    // 威胁分层：对手下一手就能成四（≥ 2500）才是必须重防，否则轻罚
    const 威胁重罚 = oppBest >= 2500 ? 1.0 : 0.2;
    const val = m.my * 1.15 + m.blk * 0.55 - oppBest * 威胁重罚 + myNext * 0.4;
    if (val > bestVal){ bestVal = val; best = m; }
  }
  return best;
}

/* ================= 界面 ================= */
function setMsg(t){ $('msg').textContent = t || ''; }
function saveState(){
  history.push({
    board: board.map(r => r.slice()),
    turn, lastMove: lastMove ? { ...lastMove } : null,
    gameOver, winCells: winCells ? winCells.map(c => [...c]) : null
  });
}
function restoreState(){
  const h = history.pop();
  board = h.board.map(r => r.slice());
  turn = h.turn;
  lastMove = h.lastMove;
  gameOver = h.gameOver;
  winCells = h.winCells ? h.winCells.map(c => [...c]) : null;
}
function refreshUI(){
  const sb = $('sideB'), sw = $('sideW');
  if (mode === 'ai'){
    sb.textContent = '⚫ 你';
    sw.textContent = '⚪ 电脑';
  } else {
    sb.textContent = '⚫';
    sw.textContent = '⚪';
  }
  sb.classList.toggle('active', !gameOver && turn === BLACK);
  sw.classList.toggle('active', !gameOver && turn === WHITE);
  const tt = $('turnText');
  tt.classList.remove('mine', 'thinking', 'over');
  if (gameOver){
    tt.textContent = '对局结束';
    tt.classList.add('over');
  } else if (aiThinking){
    tt.textContent = '电脑在想…';
    tt.classList.add('thinking');
  } else if (mode === 'ai'){
    if (turn === humanSide){ tt.textContent = '轮到你啦'; tt.classList.add('mine'); }
    else { tt.textContent = '电脑在想…'; tt.classList.add('thinking'); }
  } else {
    tt.textContent = turn === BLACK ? '该黑棋下' : '该白棋下';
  }
  draw();
}

function resizeCanvas(){
  // 与围棋一致：按棋盘容器（grid 列宽）量尺寸，容器隐藏时跳过避免算出 0
  const box = $('boardBox');
  const avail = box ? box.clientWidth : 0;
  if (!avail) return;
  const maxW = 520;
  const cssW = Math.min(avail, maxW);
  cell = Math.floor(cssW / (N - 1 + 1.12));
  margin = Math.floor(cell * 0.56);
  canvasSize = cell * (N - 1) + margin * 2;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = canvasSize * dpr;
  canvas.height = (canvasSize + TOP_PAD) * dpr;
  canvas.style.width = canvasSize + 'px';
  canvas.style.height = (canvasSize + TOP_PAD) + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function px(x){ return margin + x * cell; }
function py(y){ return TOP_PAD + margin + y * cell; }

function drawStone(cx, cy, r, color){
  const isBlack = color === BLACK;

  // 1) 柔和投影
  ctx.save();
  ctx.shadowColor = 'rgba(60, 40, 10, .42)';
  ctx.shadowBlur = r * 0.55;
  ctx.shadowOffsetY = r * 0.24;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = isBlack ? '#202226' : '#e6dfd0';
  ctx.fill();
  ctx.restore();

  // 2) 玻璃质感主体
  const g = ctx.createRadialGradient(cx - r * 0.36, cy - r * 0.44, r * 0.06, cx, cy, r * 1.1);
  if (isBlack){
    g.addColorStop(0, '#8a9099');
    g.addColorStop(0.32, '#454a52');
    g.addColorStop(0.68, '#202226');
    g.addColorStop(1, '#0a0b0d');
  } else {
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.42, '#fbf8f1');
    g.addColorStop(0.78, '#e6dfd0');
    g.addColorStop(1, '#bdb29c');
  }
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();

  // 3) 边缘高光（上亮下暗）
  const rim = ctx.createLinearGradient(cx, cy - r, cx, cy + r);
  if (isBlack){
    rim.addColorStop(0, 'rgba(255,255,255,.6)');
    rim.addColorStop(0.45, 'rgba(255,255,255,.12)');
    rim.addColorStop(1, 'rgba(0,0,0,.5)');
  } else {
    rim.addColorStop(0, 'rgba(255,255,255,.98)');
    rim.addColorStop(0.45, 'rgba(255,255,255,.5)');
    rim.addColorStop(1, 'rgba(120, 95, 60, .45)');
  }
  ctx.lineWidth = Math.max(1, r * 0.075);
  ctx.strokeStyle = rim;
  ctx.stroke();

  // 4) 顶部玻璃反光
  const hl = ctx.createLinearGradient(cx, cy - r * 0.86, cx, cy + r * 0.05);
  if (isBlack){
    hl.addColorStop(0, 'rgba(255,255,255,.62)');
    hl.addColorStop(0.6, 'rgba(255,255,255,.16)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
  } else {
    hl.addColorStop(0, 'rgba(255,255,255,.95)');
    hl.addColorStop(0.6, 'rgba(255,255,255,.4)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
  }
  ctx.beginPath();
  ctx.ellipse(cx, cy - r * 0.32, r * 0.58, r * 0.4, 0, 0, Math.PI * 2);
  ctx.fillStyle = hl;
  ctx.fill();
}

function draw(){
  ctx.clearRect(0, 0, canvasSize, canvasSize + TOP_PAD);

  // 棋盘线
  ctx.strokeStyle = '#7a5a2e';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i < N; i++){
    ctx.moveTo(px(0), py(i)); ctx.lineTo(px(N - 1), py(i));
    ctx.moveTo(px(i), py(0)); ctx.lineTo(px(i), py(N - 1));
  }
  ctx.stroke();

  // 星位小圆点
  const stars = N >= 15 ? [[3,3],[11,3],[7,7],[3,11],[11,11]] : [[2,2],[6,2],[4,4],[2,6],[6,6]];
  ctx.fillStyle = '#7a5a2e';
  for (const [sx, sy] of stars){
    if (sx < N && sy < N){
      ctx.beginPath();
      ctx.arc(px(sx), py(sy), Math.max(2, cell * 0.075), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // 棋子
  const r = cell * 0.42;
  for (let y = 0; y < N; y++){
    for (let x = 0; x < N; x++){
      const v = board[y][x];
      if (!v) continue;
      drawStone(px(x), py(y), r, v);
    }
  }

  // 最后一手小标记
  if (lastMove && board[lastMove.y][lastMove.x] && !winCells){
    const cx = px(lastMove.x), cy = py(lastMove.y);
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(2.5, cell * 0.09), 0, Math.PI * 2);
    ctx.fillStyle = '#e8452c';
    ctx.fill();
  }

  // 获胜的五颗连线
  if (winCells && winCells.length >= 2){
    const a = winCells[0], b = winCells[winCells.length - 1];
    ctx.strokeStyle = 'rgba(232,69,44,.85)';
    ctx.lineWidth = Math.max(4, cell * 0.14);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(px(a[0]), py(a[1]));
    ctx.lineTo(px(b[0]), py(b[1]));
    ctx.stroke();
  }

  // 提示闪烁圈
  if (hintPoint){
    const a = 0.35 + 0.45 * Math.abs(Math.sin(hintPhase));
    ctx.beginPath();
    ctx.arc(px(hintPoint.x), py(hintPoint.y), cell * (0.45 + 0.12 * Math.abs(Math.sin(hintPhase))), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(232,161,92,${a})`;
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

/* ================= 下棋流程 ================= */
function pushHistory(){ saveState(); }

function applyMove(x, y){
  board[y][x] = turn;
  lastMove = { x, y };
  hintPoint = null;
  stopHintAnim();
  sMove();
  const w = checkWin(x, y, turn);
  if (w){
    winCells = w;
    endGame(turn);
    return true;
  }
  let stones = 0;
  for (let yy = 0; yy < N; yy++) for (let xx = 0; xx < N; xx++) if (board[yy][xx]) stones++;
  if (stones >= N * N){ endGame(0); return true; }
  turn = 3 - turn;
  return false;
}

function checkWin(x, y, color){
  for (const [dx, dy] of DIRS){
    const cells = [[x, y]];
    for (let s = 1; s < 5; s++){
      const nx = x + dx * s, ny = y + dy * s;
      if (!inb(nx, ny) || board[ny][nx] !== color) break;
      cells.push([nx, ny]);
    }
    for (let s = 1; s < 5; s++){
      const nx = x - dx * s, ny = y - dy * s;
      if (!inb(nx, ny) || board[ny][nx] !== color) break;
      cells.unshift([nx, ny]);
    }
    if (cells.length >= 5) return cells;
  }
  return null;
}

function humanPlay(x, y){
  if (gameOver) return;
  if (aiThinking){ setMsg('等电脑想一下下～'); return; }
  if (mode === 'ai' && turn !== humanSide) return;
  if (!inb(x, y)) return;
  if (board[y][x] !== 0){ setMsg('这里已经有棋子啦'); return; }
  ensureAudio();
  setMsg('');
  pushHistory();
  const ended = applyMove(x, y);
  refreshUI();
  if (!ended && mode === 'ai' && turn !== humanSide){
    aiThinking = true;
    refreshUI();
    setTimeout(aiPlay, 380);
  }
}

function aiPlay(){
  if (gameOver || mode !== 'ai' || turn === humanSide){ aiThinking = false; refreshUI(); return; }
  try{
    const p = aiPick(turn);
    aiThinking = false;
    if (!p){ endGame(0); refreshUI(); return; }
    const ended = applyMove(p.x, p.y);
    refreshUI();
    if (!ended) setMsg('');
  }catch(e){
    console.error('电脑下棋出错：', e);
    aiThinking = false;
    refreshUI();
  }
}

function endGame(winner){
  gameOver = true;
  aiThinking = false;
  stopHintAnim();
  hintPoint = null;
  setMsg('');
  const title = $('resultTitle');
  const sub = $('resultSub');
  const info = $('resultInfo');
  let stones = 0;
  for (let yy = 0; yy < N; yy++) for (let xx = 0; xx < N; xx++) if (board[yy][xx]) stones++;

  if (winner === 0){
    title.textContent = '平局！';
    sub.textContent = '棋盘都下满了，谁也没有连成五颗。';
  } else if (mode === 'ai'){
    if (winner === humanSide){
      title.textContent = '你赢啦！';
      sub.textContent = '连成五颗啦，太厉害了！';
      sWin();
    } else {
      title.textContent = '电脑赢啦';
      sub.textContent = '再来一次，肯定能赢它。';
      sLose();
    }
  } else {
    title.textContent = winner === BLACK ? '黑棋赢啦！' : '白棋赢啦！';
    sub.textContent = (winner === BLACK ? '黑棋' : '白棋') + '先连成五颗，获得胜利！';
    sWin();
  }
  info.textContent = '这一局一共下了 ' + stones + ' 颗棋子，棋盘是 ' + N + ' 路。';
  $('mask').classList.add('show');
  refreshUI();
}

/* ================= 悔棋 / 提示 / 重新开始 ================= */
function undo(){
  if (aiThinking) return;
  if (!history.length){ setMsg('还没有可以悔的棋哦'); return; }
  restoreState();
  if (mode === 'ai'){
    while (history.length && turn !== humanSide) restoreState();
  }
  gameOver = false;
  winCells = null;
  hintPoint = null;
  stopHintAnim();
  $('mask').classList.remove('show');
  setMsg('已经退回上一步啦');
  refreshUI();
}

function showHint(){
  if (gameOver){ setMsg('这一局已经结束啦'); return; }
  if (aiThinking) return;
  if (mode === 'ai' && turn !== humanSide) return;
  const cands = candidates(board);
  if (!cands.length) return;
  try{
    const p = aiPick(turn, 20);
    if (!p) return;
    hintPoint = { x: p.x, y: p.y };
    setMsg('亮点这里试试看～');
    startHintAnim();
  }catch(e){
    console.error('提示出错：', e);
  }
}

function startHintAnim(){
  stopHintAnim();
  hintPhase = 0;
  const loop = () => {
    if (!hintPoint){ hintRaf = null; return; }
    hintPhase += 0.14;
    draw();
    hintRaf = requestAnimationFrame(loop);
  };
  hintRaf = requestAnimationFrame(loop);
}
function stopHintAnim(){
  if (hintRaf){ cancelAnimationFrame(hintRaf); hintRaf = null; }
}

function resetGame(){
  $('confirmMask').classList.remove('show');
  newBoard();
}

/* ================= 事件绑定 ================= */
canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const cx = e.clientX - rect.left, cy = e.clientY - rect.top;
  const x = Math.round((cx - margin) / cell);
  const y = Math.round((cy - TOP_PAD - margin) / cell);
  if (x < 0 || x >= N || y < 0 || y >= N) return;
  const dx = cx - px(x), dy = cy - py(y);
  if (Math.sqrt(dx * dx + dy * dy) > cell * 0.55) return;
  humanPlay(x, y);
});

$('playSeg').addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (!btn || aiThinking) return;
  $$('#wz-playSeg button').forEach(b => b.classList.remove('on'));
  btn.classList.add('on');
  const newMode = btn.dataset.mode;
  const newLevel = parseInt(btn.dataset.level, 10);
  const needReset = newMode !== mode || (newMode === 'ai' && newLevel !== level);
  mode = newMode;
  level = newLevel;
  if (needReset){
    newBoard();
    setMsg(mode === 'ai' ? ('已切换到 ' + LEVEL_NAME[level] + '，重新开始一局') : '已切换到双人模式，重新开始一局');
  }
});

$$('[data-size]').forEach(btn => {
  btn.addEventListener('click', () => {
    if (aiThinking) return;
    const s = parseInt(btn.dataset.size, 10);
    if (s === N) return;
    N = s;
    $$('[data-size]').forEach(b => b.classList.toggle('on', parseInt(b.dataset.size, 10) === N));
    resizeCanvas();
    newBoard();
    setMsg('换成了 ' + N + ' 路棋盘');
  });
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
$('btnConfirmRestart').addEventListener('click', resetGame);
$('btnAgain').addEventListener('click', resetGame);
$('btnSound').addEventListener('click', () => {
  soundOn = !soundOn;
  $('btnSound').classList.toggle('muted', !soundOn);
  if (soundOn){ ensureAudio(); sMove(); }
});


window.addEventListener('resize', () => {
  const page = document.getElementById('page-go');
  const pane = document.getElementById('chess-wuziqi');
  if (page && page.classList.contains('active') && pane && !pane.hidden){ resizeCanvas(); draw(); }
});

/* ================= 启动 ================= */
$$('[data-size]').forEach(b => b.classList.toggle('on', parseInt(b.dataset.size, 10) === N));

/* 进入页面时才初始化：容器隐藏时量不到宽度，画布尺寸要等可见后再算 */
let 已初始化 = false;
function 进入五子棋页面(){
  const pane = document.getElementById('chess-wuziqi');
  if (pane && pane.hidden) return;
  if (!已初始化){ 已初始化 = true; newBoard(); }
  resizeCanvas();
  draw();
}
window.五子棋进入页面 = 进入五子棋页面;

})();
