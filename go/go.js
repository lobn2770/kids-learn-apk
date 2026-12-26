/* 围棋练习（v2.81）：主页面内嵌版，由 go/go.html 的脚本改造而来，逻辑未变。 */
(function () {
/* ================= 基础状态 ================= */
const BLACK = 1, WHITE = 2;

function detectSize(){
  const ua = navigator.userAgent || '';
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const touchPoints = navigator.maxTouchPoints || 0;
  const shortSide = Math.min(window.innerWidth, window.innerHeight);

  const isPhone = /iPhone|iPod|Android.*Mobile|Mobile.*Android|HarmonyOS|Phone|Windows Phone/i.test(ua);
  const isPad = /iPad|Tablet|Android(?!.*Mobile)/i.test(ua)
             || (touchPoints > 1 && !isPhone && shortSide >= 600);

  if (isPhone) return 7;
  if (isPad) return 13;
  if (coarse && shortSide < 560) return 7;
  return 13;
}

let N = detectSize();
let board = [];
let turn = BLACK;
let blackCaptured = 0;   // 黑棋吃掉的白子数
let whiteCaptured = 0;   // 白棋吃掉的黑子数
let history = [];
let lastMove = null;
let gameOver = false;
let passCount = 0;
let aiThinking = false;
let aiNoMove = 0;        // 电脑连续没地方下的次数
let koBoard = null;      // 上一手之前的局面，用来判打劫
let hintPoint = null;    // 提示点
let hintRaf = null, hintPhase = 0;

let mode = 'ai';
let level = 10;          // 10 初级 / 15 中级 / 20 高级
const LEVEL_NAME = { 10: 'AI 初级', 15: 'AI 中级', 20: 'AI 高级' };
const humanSide = BLACK;

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
let cell = 36, margin = 26, canvasSize = 0;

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
function sCapture(){ tone(760, .1, 0); tone(1040, .13, .1); }
function sWin(){ tone(660, .16, 0); tone(880, .16, .13); tone(1180, .22, .26); }
function sLose(){ tone(330, .22, 0); tone(260, .26, .16); }

/* ================= 棋盘规则 ================= */
function neighbors(x, y){
  const out = [];
  if (x > 0) out.push([x-1, y]);
  if (x < N-1) out.push([x+1, y]);
  if (y > 0) out.push([x, y-1]);
  if (y < N-1) out.push([x, y+1]);
  return out;
}

function groupAt(b, x, y){
  const color = b[y][x];
  if (!color) return null;
  const seen = new Set(), stack = [[x,y]], stones = [], lib = new Set();
  while (stack.length){
    const [cx, cy] = stack.pop();
    const key = cx + ',' + cy;
    if (seen.has(key)) continue;
    seen.add(key); stones.push([cx, cy]);
    for (const [nx, ny] of neighbors(cx, cy)){
      const v = b[ny][nx];
      if (v === 0) lib.add(nx + ',' + ny);
      else if (v === color && !seen.has(nx + ',' + ny)) stack.push([nx, ny]);
    }
  }
  return { stones, liberties: [...lib], color };
}

function sameBoard(a, b){
  if (!a || !b || a.length !== b.length) return false;
  for (let y = 0; y < a.length; y++){
    if (a[y].length !== b[y].length) return false;
    for (let x = 0; x < a[y].length; x++) if (a[y][x] !== b[y][x]) return false;
  }
  return true;
}

/* 尝试落子；forbid 传入上一手之前的局面则启用打劫禁着 */
function tryMove(b, x, y, color, forbid){
  if (!b[y] || b[y][x] !== 0) return { ok:false, reason:'occupied' };
  const nb = b.map(r => r.slice());
  nb[y][x] = color;
  const opp = color === BLACK ? WHITE : BLACK;
  const captured = [];
  const checked = new Set();
  for (const [nx, ny] of neighbors(x, y)){
    if (nb[ny][nx] === opp){
      const g = groupAt(nb, nx, ny);
      if (g.liberties.length === 0){
        for (const [sx, sy] of g.stones){
          const k = sx + ',' + sy;
          if (!checked.has(k)){ checked.add(k); captured.push([sx, sy]); nb[sy][sx] = 0; }
        }
      }
    }
  }
  const myg = groupAt(nb, x, y);
  if (myg.liberties.length === 0 && captured.length === 0) return { ok:false, reason:'suicide' };
  if (forbid && sameBoard(nb, forbid)) return { ok:false, reason:'ko' };
  return { ok:true, board:nb, captured };
}

function legalMoves(b, color, useKo){
  const out = [];
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++){
    if (b[y][x] === 0 && tryMove(b, x, y, color, useKo ? koBoard : null).ok) out.push([x, y]);
  }
  return out;
}

function candidateMoves(b, color, useKo){
  const near = new Set();
  let hasStone = false;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++){
    if (b[y][x] !== 0){
      hasStone = true;
      for (const [nx, ny] of neighbors(x, y)){
        if (b[ny][nx] === 0) near.add(nx + ',' + ny);
      }
    }
  }
  let pts = [];
  if (hasStone){
    for (const k of near){
      const [x, y] = k.split(',').map(Number);
      if (tryMove(b, x, y, color, useKo ? koBoard : null).ok) pts.push([x, y]);
    }
  }
  if (pts.length === 0) pts = legalMoves(b, color, useKo);
  return pts;
}

/* ================= AI ================= */
function evaluateMove(b, x, y, color, lv){
  const res = tryMove(b, x, y, color);
  if (!res.ok) return -Infinity;
  const nb = res.board;
  const opp = color === BLACK ? WHITE : BLACK;
  let score = 0;

  score += res.captured.length * 100;
  for (const [nx, ny] of neighbors(x, y)){
    if (nb[ny][nx] === opp){
      const g = groupAt(nb, nx, ny);
      if (g.liberties.length === 1) score += 25;
      else if (g.liberties.length === 2) score += 8;
    }
  }
  const myg = groupAt(nb, x, y);
  if (myg.liberties.length === 1) score -= 20;
  else if (myg.liberties.length === 2) score -= 5;
  score += Math.min(myg.liberties.length, 4) * 3;

  let friendly = 0, enemy = 0;
  for (const [nx, ny] of neighbors(x, y)){
    if (nb[ny][nx] === color) friendly++;
    if (nb[ny][nx] === opp) enemy++;
  }
  score += friendly * 6 + enemy * 3;

  const dEdge = Math.min(x, y, N-1-x, N-1-y);
  if (dEdge === 1) score += 6;
  else if (dEdge === 2) score += 5;

  // 防止「填眼」：不往对方/自己的眼里塞子，也不下在刚被提走的位置
  let oppN = 0, mineN = 0, emptyN = 0;
  for (const [nx, ny] of neighbors(x, y)){
    const v = nb[ny][nx];
    if (v === opp) oppN++;
    else if (v === color) mineN++;
    else emptyN++;
  }
  if (res.captured.length === 0){
    if (dEdge > 0){                 // 边线上不算眼
      if (oppN === 4) score -= 140;             // 完全在对方包围里，纯粹送死
      else if (oppN === 3 && mineN === 0) score -= 70;
      if (mineN === 4) score -= 90;             // 填自己的眼，自紧气
    }
    if (myg.liberties.length <= 1) score -= 50; // 下完只剩一口气
    else if (myg.liberties.length === 2 && oppN >= 3) score -= 25;
  }

  if (lv >= 20){
    const oppMoves = candidateMoves(nb, opp, false).slice(0, 16);
    let oppBest = 0;
    for (const [mx, my] of oppMoves){
      const r = tryMove(nb, mx, my, opp);
      if (r.ok){
        let s = r.captured.length * 100;
        const og = groupAt(r.board, mx, my);
        if (og.liberties.length === 1) s += 15;
        oppBest = Math.max(oppBest, s);
      }
    }
    score -= oppBest * 0.6;
  }
  return score;
}

function quickScore(b, x, y, color){
  const opp = color === BLACK ? WHITE : BLACK;
  let f = 0, e = 0;
  for (const [nx, ny] of neighbors(x, y)){
    if (b[ny][nx] === color) f++;
    else if (b[ny][nx] === opp) e++;
  }
  return f * 2 + e;
}

/* v1.0.5：一个空点所在的空域（4 连通空点）只贴着某一方的棋子，就算这一方围好的空。
   落在自己围好的空里 = 填自己的空（没价值），是原来 AI 一直填子、对局永不结束的主因。 */
function 空域归属(b, x, y){
  const seen = new Set([x + ',' + y]);
  const st = [[x, y]];
  let 碰黑 = false, 碰白 = false;
  while (st.length){
    const [cx, cy] = st.pop();
    for (const [nx, ny] of neighbors(cx, cy)){
      const v = b[ny][nx];
      if (v === 0){ const k = nx + ',' + ny; if (!seen.has(k)){ seen.add(k); st.push([nx, ny]); } }
      else if (v === BLACK) 碰黑 = true;
      else 碰白 = true;
    }
  }
  if (碰黑 && !碰白) return BLACK;
  if (碰白 && !碰黑) return WHITE;
  return 0;
}

/* 过滤掉“落在自己空里”的无效点；能提子的点保留（可能是打吃 / 救棋） */
function 过滤无价值点(moves, color){
  return moves.filter(([x, y]) => {
    const r = tryMove(board, x, y, color, koBoard);
    if (!r.ok) return false;
    if (r.captured.length) return true;
    return 空域归属(board, x, y) !== color;
  });
}

function aiPick(color){
  let moves = candidateMoves(board, color, true);
  if (!moves.length) return null;

  // v1.0.5：过滤无价值点；全部过滤光 → 主动停一手（原来只有无合法点才会停）
  moves = 过滤无价值点(moves, color);
  if (!moves.length) return { 停手: true };

  // 10 段：有一定概率完全乱下，让它明显比高段位弱（v1.0.5：0.35→0.55，
  // 过滤掉自填空之后初级不再送分，不加大放水就和中级拉不开差距）
  if (level <= 10 && Math.random() < 0.55){
    const p = moves[Math.floor(Math.random() * moves.length)];
    return { x: p[0], y: p[1] };
  }

  if (moves.length > 40){
    moves = moves
      .map(([x, y]) => ({ x, y, q: quickScore(board, x, y, color) }))
      .sort((a, b) => b.q - a.q)
      .slice(0, 40)
      .map(m => [m.x, m.y]);
  }
  const scored = moves.map(([x, y]) => ({ x, y, s: evaluateMove(board, x, y, color, level) }));
  scored.sort((a, b) => b.s - a.s);

  const randRatio = level <= 10 ? 0.92 : level <= 15 ? 0.45 : 0.03;
  const pool = level <= 10 ? Math.min(8, scored.length)
             : level <= 15 ? Math.min(4, scored.length) : 1;
  if (Math.random() < randRatio){
    return scored[Math.floor(Math.random() * Math.min(scored.length, pool + 2))];
  }
  return scored[Math.floor(Math.random() * pool)];
}

/* 提示用的最佳点（永远用最高水平评估） */
function bestMoveFor(color){
  const moves = 过滤无价值点(candidateMoves(board, color, true), color);
  if (!moves.length) return null;
  let best = null, bs = -Infinity;
  for (const [x, y] of moves){
    const s = evaluateMove(board, x, y, color, 20);
    if (s > bs){ bs = s; best = [x, y]; }
  }
  return best;
}

/* ================= 对局流程 ================= */
function pushHistory(){
  history.push({
    board: board.map(r => r.slice()),
    turn, blackCaptured, whiteCaptured,
    lastMove, passCount, koBoard, aiNoMove
  });
}

/* 返回 {ok, captured, reason} */
function placeStone(x, y, color){
  const res = tryMove(board, x, y, color, koBoard);
  if (!res.ok) return res;
  pushHistory();
  const before = board;
  board = res.board;
  koBoard = before;
  if (color === BLACK) blackCaptured += res.captured.length;
  else whiteCaptured += res.captured.length;
  lastMove = { x, y, color };
  passCount = 0;
  aiNoMove = 0;
  hintPoint = null;
  passPromptOpen = false;
  document.getElementById('passMask').classList.remove('show');
  sMove();
  if (res.captured.length) sCapture();
  return res;
}

function newGame(){
  board = Array.from({length: N}, () => Array(N).fill(0));
  turn = BLACK;
  blackCaptured = 0; whiteCaptured = 0;
  history = []; lastMove = null;
  gameOver = false; passCount = 0; aiThinking = false;
  aiNoMove = 0; koBoard = null; hintPoint = null;
  passPromptOpen = false;
  document.getElementById('mask').classList.remove('show');
  document.getElementById('confirmMask').classList.remove('show');
  document.getElementById('passMask').classList.remove('show');
  setMsg('');
  refreshUI();
}

function humanPlay(x, y){
  if (gameOver) return;
  if (aiThinking){ setMsg('等电脑想一下下～'); return; }
  if (mode === 'ai' && turn !== humanSide) return;

  const res = placeStone(x, y, turn);
  if (res.ok){
    turn = turn === BLACK ? WHITE : BLACK;
    setMsg(res.captured.length ? '好厉害，吃掉 ' + res.captured.length + ' 颗！' : '');
    refreshUI();
    if (mode === 'ai' && turn !== humanSide && !gameOver){
      aiThinking = true;
      refreshUI();
      setTimeout(aiPlay, 380);
    }
  } else if (res.reason === 'ko'){
    setMsg('这里刚被提过，不能马上提回去（打劫）');
  } else if (res.reason === 'suicide'){
    setMsg('这里放下去就没气了，换一个地方吧');
  } else {
    setMsg('这里已经有棋子啦');
  }
}

function aiPass(){
  pushHistory();
  passCount++;
  turn = turn === BLACK ? WHITE : BLACK;
  aiThinking = false;
  setMsg('电脑停一手');
  if (passCount >= 2){ endGame(); return; }
  refreshUI();
  showPassPrompt();   // 提醒孩子：你也停一手就结束
}

/* 停一手提醒：只在轮到人类一方时弹出 */
let passPromptOpen = false;
function showPassPrompt(){
  if (gameOver) return;
  if (mode === 'ai' && turn !== humanSide) return;   // 还在电脑回合，别打断
  passPromptOpen = true;
  document.getElementById('passMask').classList.add('show');
}

function aiPlay(){
  // v1.0.5：防竞态——切难度 / 换棋盘 / 重开后，旧的 380ms 定时器仍会触发 aiPlay。
  // 必须确认：对局未结束、仍在等待 AI、仍是 AI 回合，否则作废（否则会替玩家落子并卡死）
  if (gameOver || !aiThinking || mode !== 'ai' || turn === humanSide){ aiThinking = false; return; }
  try{
    let pick = aiPick(turn);
    if (pick && pick.停手){
      // v1.0.5：AI 判断棋盘上没有有价值的落点了，主动停一手（走 aiPass）
      aiThinking = false;
      aiPass();
      return;
    }
    if (!pick){
      // 兜底：若只是被评估漏掉，从真实合法点里补一个
      const real = legalMoves(board, turn, true);
      if (real.length){
        pick = { x: real[0][0], y: real[0][1] };
      }
    }
    if (pick){
      const res = placeStone(pick.x, pick.y, turn);
      if (res.ok){
        turn = turn === BLACK ? WHITE : BLACK;
        aiThinking = false;
        setMsg(res.captured.length ? '电脑吃掉 ' + res.captured.length + ' 颗' : '');
        refreshUI();
        return;
      }
    }

    // 无棋可下：第一次停手提示，第二次确认则直接结束
    aiNoMove++;
    aiThinking = false;
    if (aiNoMove >= 2){
      setMsg('电脑没地方下了，一起数分数吧');
      endGame();
      return;
    }
    passCount++;
    turn = turn === BLACK ? WHITE : BLACK;
    setMsg('电脑没地方下了，停一手。你也可以点「停一手」结束');
    refreshUI();
    showPassPrompt();
  }catch(e){
    console.error('AI 落子出错：', e);
    aiThinking = false;
    turn = turn === BLACK ? WHITE : BLACK;
    refreshUI();
  }
}

function doPass(){
  if (gameOver) return;
  if (aiThinking){ setMsg('等电脑想一下下～'); return; }
  if (mode === 'ai' && turn !== humanSide) return;
  pushHistory();
  passCount++;
  turn = turn === BLACK ? WHITE : BLACK;
  setMsg(passCount >= 2 ? '两个人都停手了，一起数分数' : '停一手，等对方下');
  if (passCount >= 2){ endGame(); return; }
  refreshUI();
  if (mode === 'ai' && turn !== humanSide && !gameOver){
    aiThinking = true;
    setTimeout(aiPassOrPlay, 380);
  } else if (mode === 'pvp'){
    showPassPrompt();   // 双人：提醒另一个人
  }
}

function aiPassOrPlay(){
  // v1.0.5：与 aiPlay 同样防竞态（玩家停一手后重开，旧定时器不应再生效）
  if (gameOver || !aiThinking || mode !== 'ai' || turn === humanSide){ aiThinking = false; return; }
  const moves = legalMoves(board, turn, true);
  if (moves.length === 0) aiPass();
  else aiPlay();
}

function undo(){
  if (aiThinking) return;
  if (history.length === 0){ setMsg('还没有可以悔的棋'); return; }
  // v1.0.5：AI 模式下一直退到玩家回合为止。
  // 原写法在终局后只退 1 步，会停在电脑回合不动，玩家什么也点不了
  let guard = history.length;
  do {
    const h = history.pop();
    board = h.board.map(r => r.slice());
    turn = h.turn;
    blackCaptured = h.blackCaptured;
    whiteCaptured = h.whiteCaptured;
    lastMove = h.lastMove;
    passCount = h.passCount;
    koBoard = h.koBoard;
    aiNoMove = h.aiNoMove;
  } while (mode === 'ai' && turn !== humanSide && history.length && --guard > 0);
  gameOver = false;
  passPromptOpen = false;
  document.getElementById('mask').classList.remove('show');
  document.getElementById('passMask').classList.remove('show');
  setMsg('已经退回上一步');
  refreshUI();
}

/* ================= 终局数子 ================= */
function endGame(){
  gameOver = true;
  aiThinking = false;
  hintPoint = null;
  let bStones = 0, wStones = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++){
    if (board[y][x] === BLACK) bStones++;
    else if (board[y][x] === WHITE) wStones++;
  }
  const visited = Array.from({length: N}, () => Array(N).fill(false));
  let bTerritory = 0, wTerritory = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++){
    if (board[y][x] === 0 && !visited[y][x]){
      let region = 0, touchB = false, touchW = false;
      const stack = [[x,y]];
      while (stack.length){
        const [cx, cy] = stack.pop();
        if (visited[cy][cx] || board[cy][cx] !== 0) continue;
        visited[cy][cx] = true; region++;
        for (const [nx, ny] of neighbors(cx, cy)){
          const v = board[ny][nx];
          if (v === BLACK) touchB = true;
          else if (v === WHITE) touchW = true;
          else if (!visited[ny][nx]) stack.push([nx, ny]);
        }
      }
      if (touchB && !touchW) bTerritory += region;
      else if (touchW && !touchB) wTerritory += region;
    }
  }
  // v1.0.5：统一按「数子法」计分——子 + 围住的空。原先把被提的子再加一遍，等于提子算两次
  const bScore = bStones + bTerritory;
  const wScore = wStones + wTerritory;

  const isAI = mode === 'ai';
  const blackWin = bScore > wScore;
  const whiteWin = wScore > bScore;

  let title, sub;
  if (isAI){
    if (blackWin){ title='你赢啦！'; sub='太棒了，比电脑还厉害！'; }
    else if (whiteWin){ title='电脑赢啦'; sub='再来一次，肯定能赢它。'; }
    else { title='平局！'; sub='你和电脑一样厉害。'; }
  } else {
    if (blackWin){ title='黑棋赢啦！'; sub='黑棋拿到的分数更多。'; }
    else if (whiteWin){ title='白棋赢啦！'; sub='白棋拿到的分数更多。'; }
    else { title='平局！'; sub='两边的分数一样多。'; }
  }
  document.getElementById('resultTitle').textContent = title;
  document.getElementById('resultSub').textContent = sub;
  document.getElementById('resultScore').innerHTML =
    `黑棋：${bStones} 颗子 + ${bTerritory} 个空 = <b>${bScore}</b><br>` +
    `白棋：${wStones} 颗子 + ${wTerritory} 个空 = <b>${wScore}</b><br>` +
    `<span style="color:#a08a6c">小提醒：棋盘上已经没气的棋子，最好先提掉再数，分数才不会算错。</span>`;

  if (blackWin) sWin(); else if (whiteWin) sLose(); else tone(700, .18, 0);

  document.getElementById('mask').classList.add('show');
  refreshUI();
}

/* ================= 绘制 ================= */
function resizeCanvas(){
  const box = document.getElementById('goBoardBox');
  const avail = box ? box.clientWidth : 0;
  if (!avail) return;                       // 页面未显示时不重算，避免算出 0
  const maxW = 520;                          // 7 路与 13 路共用同一上限，平板下棋盘尽量大
  const cssW = Math.min(avail, maxW);
  cell = Math.floor(cssW / (N - 1 + 1.12));
  margin = Math.floor(cell * 0.56);
  canvasSize = cell * (N - 1) + margin * 2;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = canvasSize * dpr;
  canvas.height = canvasSize * dpr;
  canvas.style.width = canvasSize + 'px';
  canvas.style.height = canvasSize + 'px';
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  draw();
}

function starPoints(){
  if (N === 7) return [[2,2],[2,4],[4,2],[4,4],[3,3]];
  return [[3,3],[3,9],[9,3],[9,9],[6,6]];
}

function draw(){
  if (!ctx) return;
  ctx.clearRect(0, 0, canvasSize, canvasSize);
  const last = margin + (N - 1) * cell;

  ctx.strokeStyle = '#7a5a2e'; ctx.lineWidth = 1;
  for (let i = 0; i < N; i++){
    const p = margin + i * cell;
    ctx.beginPath(); ctx.moveTo(margin, p); ctx.lineTo(last, p); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p, margin); ctx.lineTo(p, last); ctx.stroke();
  }

  ctx.fillStyle = '#7a5a2e';
  for (const [sx, sy] of starPoints()){
    ctx.beginPath();
    ctx.arc(margin + sx * cell, margin + sy * cell, Math.max(2.5, cell * 0.09), 0, Math.PI * 2);
    ctx.fill();
  }

  // 提示闪烁点
  if (hintPoint){
    const cx = margin + hintPoint.x * cell, cy = margin + hintPoint.y * cell;
    const rr = cell * (0.32 + 0.36 * hintPhase);
    ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(232,161,92,' + (1 - hintPhase) + ')';
    ctx.lineWidth = Math.max(2, cell * 0.1);
    ctx.stroke();
  }

  for (let y = 0; y < N; y++){
    if (!board[y]) continue;
    for (let x = 0; x < N; x++){
      const v = board[y][x];
      if (!v) continue;
      const cx = margin + x * cell, cy = margin + y * cell;
      const r = cell * 0.42;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2);
      const g = ctx.createRadialGradient(cx - r/3, cy - r/3, r/5, cx, cy, r);
      if (v === BLACK){ g.addColorStop(0, '#4a4a4a'); g.addColorStop(1, '#111'); }
      else { g.addColorStop(0, '#ffffff'); g.addColorStop(1, '#d8d8d8'); }
      ctx.fillStyle = g; ctx.fill();
      ctx.strokeStyle = 'rgba(0,0,0,.22)'; ctx.lineWidth = 1; ctx.stroke();
    }
  }

  if (lastMove){
    const cx = margin + lastMove.x * cell, cy = margin + lastMove.y * cell;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(2.5, cell * 0.13), 0, Math.PI * 2);
    ctx.fillStyle = lastMove.color === BLACK ? '#e8a15c' : '#e05a5a';
    ctx.fill();
  }
}

/* ================= UI ================= */
function refreshUI(){
  document.getElementById('capB').textContent = blackCaptured;
  document.getElementById('capW').textContent = whiteCaptured;

  const t = document.getElementById('turnText');
  t.classList.remove('mine', 'thinking', 'over');
  if (gameOver){
    t.textContent = '对局结束';
    t.classList.add('over');
  } else if (mode === 'ai' && turn !== humanSide){
    t.textContent = '电脑在想…';
    t.classList.add('thinking');
  } else if (mode === 'ai'){
    t.textContent = '轮到你啦';
    t.classList.add('mine');
  } else {
    t.textContent = turn === BLACK ? '该黑棋下' : '该白棋下';
    t.classList.add('mine');
  }
  draw();
}

/* 棋盘下方的文字提示行已去掉（v2.81），此处做兼容：没有 msg 元素时静默 */
function setMsg(t){ const el = document.getElementById('msg'); if (el) el.textContent = t; }

canvas.addEventListener('click', e => {
  ensureAudio();
  if (passPromptOpen){ setMsg('先选「继续下」或「我也停一手」'); return; }
  if (aiThinking){ setMsg('等电脑想一下下～'); return; }
  const rect = canvas.getBoundingClientRect();
  const px = e.clientX - rect.left, py = e.clientY - rect.top;
  const x = Math.round((px - margin) / cell);
  const y = Math.round((py - margin) / cell);
  if (x < 0 || y < 0 || x >= N || y >= N) return;
  // v1.0.5：手指离交叉点太远时忽略，减少格点边缘误触（与五子棋、象棋一致）
  if (Math.hypot(px - (margin + x * cell), py - (margin + y * cell)) > cell * 0.6) return;
  humanPlay(x, y);
});

/* 提示 */
function startHintPulse(){
  cancelAnimationFrame(hintRaf);
  const t0 = performance.now();
  const loop = (now) => {
    const el = now - t0;
    if (el > 3200 || !hintPoint){
      hintPoint = null; hintRaf = null; hintPhase = 0; draw(); return;
    }
    hintPhase = (el % 900) / 900;
    draw();
    hintRaf = requestAnimationFrame(loop);
  };
  hintRaf = requestAnimationFrame(loop);
}

function showHint(){
  if (gameOver || aiThinking) return;
  if (mode === 'ai' && turn !== humanSide) return;
  const p = bestMoveFor(turn);
  if (!p){ setMsg('棋盘上没有地方可以下啦'); return; }
  hintPoint = { x: p[0], y: p[1] };
  setMsg('看这个一闪一闪的点～');
  startHintPulse();
}

/* 对局方式 */
document.querySelectorAll('#chess-weiqi #playSeg button').forEach(btn => {
  btn.addEventListener('click', () => {
    const nextMode = btn.dataset.mode === 'pvp' ? 'pvp' : 'ai';
    if (nextMode === 'ai') level = parseInt(btn.dataset.level, 10);
    document.querySelectorAll('#chess-weiqi #playSeg button').forEach(b => b.classList.toggle('on', b === btn));
    if (nextMode !== mode || (nextMode === 'ai')){
      mode = nextMode;
      newGame();
      setMsg(nextMode === 'ai' ? '和电脑下，电脑是 ' + LEVEL_NAME[level] : '');
    }
  });
});

/* 棋盘大小 */
document.querySelectorAll('#chess-weiqi [data-size]').forEach(btn => {
  btn.addEventListener('click', () => {
    const n = parseInt(btn.dataset.size, 10);
    document.querySelectorAll('#chess-weiqi [data-size]').forEach(b => b.classList.toggle('on', b === btn));
    if (n === N) return;
    N = n;
    resizeCanvas();
    newGame();
    setMsg('换成 ' + n + ' 路棋盘啦');
  });
});

/* 按钮 */
document.getElementById('btnRestart').addEventListener('click', () => {
  if (history.length === 0 || gameOver){ newGame(); setMsg(''); return; }
  document.getElementById('confirmMask').classList.add('show');
});
document.getElementById('btnKeepGoing').addEventListener('click', () => {
  document.getElementById('confirmMask').classList.remove('show');
});
document.getElementById('btnConfirmRestart').addEventListener('click', () => {
  document.getElementById('confirmMask').classList.remove('show');
  newGame();
  setMsg('重新开始啦');
});
document.getElementById('btnUndo').addEventListener('click', undo);
document.getElementById('btnPass').addEventListener('click', doPass);
document.getElementById('btnHint').addEventListener('click', () => { ensureAudio(); showHint(); });
document.getElementById('btnAgain').addEventListener('click', newGame);

/* 停一手提醒 */
document.getElementById('btnPassKeep').addEventListener('click', () => {
  document.getElementById('passMask').classList.remove('show');
  passPromptOpen = false;
});
document.getElementById('btnPassStop').addEventListener('click', () => {
  document.getElementById('passMask').classList.remove('show');
  passPromptOpen = false;
  doPass();
});

/* 声音开关 */
document.getElementById('btnSound').addEventListener('click', (e) => {
  soundOn = !soundOn;
  e.currentTarget.classList.toggle('muted', !soundOn);
  if (soundOn){ ensureAudio(); tone(660, .1, 0); }
});

window.addEventListener('resize', () => {
  const p = document.getElementById('page-go');
  const pane = document.getElementById('chess-weiqi');
  if (p && p.classList.contains('active') && pane && !pane.hidden) resizeCanvas();
});

document.querySelectorAll('#chess-weiqi [data-size]').forEach(b => {
  b.classList.toggle('on', parseInt(b.dataset.size, 10) === N);
});
document.querySelectorAll('#chess-weiqi #playSeg button').forEach(b => {
  b.classList.toggle('on', b.dataset.mode === 'ai' && parseInt(b.dataset.level, 10) === level);
});

/* 页面进入时才初始化：board 尺寸依赖容器可见宽度 */
let 已初始化 = false;
function 进入围棋页面(){
  const pane = document.getElementById('chess-weiqi');
  if (pane && pane.hidden) return;          // v1.0.5：不是当前展示的棋种就不算尺寸
  if (!已初始化){ 已初始化 = true; newGame(); }
  resizeCanvas();
  draw();
}
window.围棋进入页面 = 进入围棋页面;

})();
