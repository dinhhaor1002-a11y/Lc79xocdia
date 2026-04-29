/**
 * Mỗi strategy là 1 hàm:
 *   predict(history) -> "chan" | "le" | null
 *
 * history: mảng kết quả ["chan","le",...] xếp theo THỨ TỰ THỜI GIAN TĂNG DẦN
 *          (phần tử cuối là kết quả mới nhất đã biết).
 *
 * Trả về null nếu không đủ dữ liệu để dự đoán.
 *
 * Một số strategy còn trả thêm probability qua hàm `predictWithProb(history)`
 * (optional). Nếu không có, mặc định coi probability = 0.51.
 */

const C = "chan";
const L = "le";
const opp = (x) => (x === C ? L : C);

// ============ Helpers ============
function counts(arr) {
  let c = 0,
    l = 0;
  for (const x of arr) {
    if (x === C) c++;
    else if (x === L) l++;
  }
  return { c, l };
}
function majority(arr, fallback = null) {
  const { c, l } = counts(arr);
  if (c === l) return fallback;
  return c > l ? C : L;
}
function decideWithSmoothing(c, l, alpha = 1) {
  // Laplace smoothing: P(chan) = (c+alpha) / (c+l+2*alpha)
  const total = c + l + 2 * alpha;
  const pChan = (c + alpha) / total;
  if (pChan > 0.5) return { pred: C, prob: pChan };
  if (pChan < 0.5) return { pred: L, prob: 1 - pChan };
  return { pred: null, prob: 0.5 };
}

// ============ Strategies ============

export function followLast(h) {
  if (h.length < 1) return null;
  return h[h.length - 1];
}

export function antiLast(h) {
  if (h.length < 1) return null;
  return opp(h[h.length - 1]);
}

export function alternating(h) {
  if (h.length < 1) return null;
  return h.length % 2 === 0 ? h[h.length - 1] : opp(h[h.length - 1]);
}

// Markov order N, nhìn TOÀN BỘ history (giống bản cũ)
function markovOrder(N) {
  return function markov(h) {
    if (h.length < N + 5) return null;
    const key = h.slice(-N).join(",");
    let c = 0,
      l = 0;
    for (let i = 0; i <= h.length - N - 1; i++) {
      const slice = h.slice(i, i + N).join(",");
      if (slice === key) {
        const next = h[i + N];
        if (next === C) c++;
        else if (next === L) l++;
      }
    }
    if (c === 0 && l === 0) return null;
    if (c === l) return null;
    return c > l ? C : L;
  };
}

// Markov order N với CỬA SỔ TRƯỢT W phiên gần nhất + Laplace smoothing
function markovWindowed(N, W) {
  return function markovW(h) {
    if (h.length < N + 10) return null;
    const window = h.slice(-Math.min(h.length, W));
    if (window.length < N + 5) return null;
    const key = h.slice(-N).join(",");
    let c = 0,
      l = 0;
    for (let i = 0; i <= window.length - N - 1; i++) {
      const slice = window.slice(i, i + N).join(",");
      if (slice === key) {
        const next = window[i + N];
        if (next === C) c++;
        else if (next === L) l++;
      }
    }
    if (c + l < 3) return null; // không đủ support
    const { pred } = decideWithSmoothing(c, l, 0.5);
    return pred;
  };
}

function majorityWindow(N) {
  return function maj(h) {
    if (h.length < N) return null;
    return majority(h.slice(-N), null) || h[h.length - 1];
  };
}

export function streakBreak3(h) {
  if (h.length < 3) return null;
  const last = h[h.length - 1];
  let streak = 1;
  for (let i = h.length - 2; i >= 0; i--) {
    if (h[i] === last) streak++;
    else break;
  }
  if (streak >= 3) return opp(last);
  return last;
}

export function streakBreak4(h) {
  if (h.length < 4) return null;
  const last = h[h.length - 1];
  let streak = 1;
  for (let i = h.length - 2; i >= 0; i--) {
    if (h[i] === last) streak++;
    else break;
  }
  if (streak >= 4) return opp(last);
  return last;
}

export function patternAdaptive(h) {
  for (const N of [6, 5, 4, 3, 2, 1]) {
    const fn = markovOrder(N);
    const p = fn(h);
    if (p) return p;
  }
  return null;
}

export function antiMajority5(h) {
  if (h.length < 5) return null;
  const m = majority(h.slice(-5), null);
  if (!m) return null;
  return opp(m);
}

export function recentBias(h) {
  if (h.length < 10) return null;
  const N = Math.min(50, h.length);
  return majority(h.slice(-N), h[h.length - 1]);
}

/**
 * Pattern miner: thử các pattern dài từ MAXN xuống 1 trong cửa sổ trượt W,
 * tìm pattern có SUPPORT đủ và độ tin cậy cao nhất.
 */
/**
 * Run-length predictor: phân tích streak hiện tại.
 * - Đếm độ dài streak đang chạy ở cuối history.
 * - Trong cửa sổ W, đếm số lần xuất hiện streak đúng độ dài đó: bao nhiêu lần
 *   tiếp tục (next == last), bao nhiêu lần vỡ (next == opp).
 * - Nếu vỡ > tiếp tục → đoán ngược; ngược lại → theo cầu.
 */
function runLength(W = 300, minSupport = 4) {
  return function rl(h) {
    if (h.length < 10) return null;
    const window = h.slice(-Math.min(h.length, W));
    if (window.length < 10) return null;
    const last = h[h.length - 1];
    let curLen = 1;
    for (let i = h.length - 2; i >= 0; i--) {
      if (h[i] === last) curLen++;
      else break;
    }
    let cont = 0,
      brk = 0;
    let i = 0;
    while (i < window.length) {
      let j = i;
      while (j < window.length && window[j] === window[i]) j++;
      const len = j - i;
      if (j < window.length && len === curLen) {
        if (window[j] === window[i]) cont++;
        else brk++;
      }
      i = j;
    }
    if (cont + brk < minSupport) return null;
    if (brk > cont) return opp(last);
    if (cont > brk) return last;
    return null;
  };
}

/**
 * EWMA majority: phiên gần nhất có trọng số 1, lùi về quá khứ giảm theo (1-α)^k.
 * α càng lớn → càng ưu tiên gần đây.
 */
function ewmaMajority(alpha = 0.15) {
  return function ewma(h) {
    if (h.length < 10) return null;
    let scoreC = 0,
      scoreL = 0;
    let w = 1;
    for (let i = h.length - 1; i >= 0; i--) {
      if (h[i] === C) scoreC += w;
      else if (h[i] === L) scoreL += w;
      w *= 1 - alpha;
      if (w < 1e-6) break;
    }
    if (scoreC === scoreL) return null;
    return scoreC > scoreL ? C : L;
  };
}

/**
 * Bayesian Beta-Binomial: posterior P(chan) ~ Beta(c+1, l+1) trong cửa sổ W.
 * Đoán phía nào posterior > 0.5; nếu ≈ 0.5 thì null.
 */
function bayesBeta(W = 100, eps = 0.02) {
  return function bayes(h) {
    if (h.length < 20) return null;
    const window = h.slice(-Math.min(h.length, W));
    let c = 0,
      l = 0;
    for (const x of window) {
      if (x === C) c++;
      else if (x === L) l++;
    }
    const p = (c + 1) / (c + l + 2);
    if (Math.abs(p - 0.5) < eps) return null;
    return p > 0.5 ? C : L;
  };
}

/**
 * Mean reversion: nếu N phiên gần đang lệch mạnh về 1 phía (>= ratio),
 * đoán phía ngược lại. Ý tưởng: dao động sẽ trở về 50/50.
 */
function meanRevert(N = 30, ratio = 0.65) {
  return function mr(h) {
    if (h.length < N) return null;
    const slice = h.slice(-N);
    const { c, l } = counts(slice);
    const total = c + l;
    if (total < N * 0.8) return null;
    const pChan = c / total;
    if (pChan >= ratio) return L;
    if (pChan <= 1 - ratio) return C;
    return null;
  };
}

function patternMiner(maxN = 8, W = 300, minSupport = 4) {
  return function miner(h) {
    if (h.length < 20) return null;
    const window = h.slice(-Math.min(h.length, W));
    let bestProb = 0.5;
    let bestPred = null;
    for (let N = maxN; N >= 1; N--) {
      if (window.length < N + 5) continue;
      const key = h.slice(-N).join(",");
      let c = 0,
        l = 0;
      for (let i = 0; i <= window.length - N - 1; i++) {
        let match = true;
        for (let j = 0; j < N; j++) {
          if (window[i + j] !== h[h.length - N + j]) {
            match = false;
            break;
          }
        }
        if (match) {
          const next = window[i + N];
          if (next === C) c++;
          else if (next === L) l++;
        }
      }
      if (c + l < minSupport) continue;
      const { pred, prob } = decideWithSmoothing(c, l, 0.5);
      if (pred && prob > bestProb) {
        bestProb = prob;
        bestPred = pred;
      }
    }
    return bestPred;
  };
}

export const STRATEGIES = [
  { name: "follow-last", fn: followLast, desc: "Theo cầu phiên trước" },
  { name: "anti-last", fn: antiLast, desc: "Bẻ cầu phiên trước" },
  { name: "alternating", fn: alternating, desc: "Luân phiên parity" },
  { name: "markov-1", fn: markovOrder(1), desc: "Markov full lịch sử (1)" },
  { name: "markov-2", fn: markovOrder(2), desc: "Markov full lịch sử (2)" },
  { name: "markov-3", fn: markovOrder(3), desc: "Markov full lịch sử (3)" },
  { name: "markov-4", fn: markovOrder(4), desc: "Markov full lịch sử (4)" },
  { name: "markov-5", fn: markovOrder(5), desc: "Markov full lịch sử (5)" },
  { name: "markovW-2x100", fn: markovWindowed(2, 100), desc: "Markov-2 cửa sổ 100" },
  { name: "markovW-3x100", fn: markovWindowed(3, 100), desc: "Markov-3 cửa sổ 100" },
  { name: "markovW-2x200", fn: markovWindowed(2, 200), desc: "Markov-2 cửa sổ 200" },
  { name: "markovW-3x200", fn: markovWindowed(3, 200), desc: "Markov-3 cửa sổ 200" },
  { name: "markovW-4x300", fn: markovWindowed(4, 300), desc: "Markov-4 cửa sổ 300" },
  { name: "majority-5", fn: majorityWindow(5), desc: "Đa số 5 phiên" },
  { name: "majority-10", fn: majorityWindow(10), desc: "Đa số 10 phiên" },
  { name: "majority-20", fn: majorityWindow(20), desc: "Đa số 20 phiên" },
  { name: "majority-50", fn: majorityWindow(50), desc: "Đa số 50 phiên" },
  { name: "streak-break-3", fn: streakBreak3, desc: "Bẻ khi streak >=3" },
  { name: "streak-break-4", fn: streakBreak4, desc: "Bẻ khi streak >=4" },
  { name: "pattern-adaptive", fn: patternAdaptive, desc: "Markov adaptive 6→1" },
  { name: "anti-majority-5", fn: antiMajority5, desc: "Ngược đa số 5 phiên" },
  { name: "recent-bias-50", fn: recentBias, desc: "Bias 50 phiên" },
  { name: "pattern-miner-8x300", fn: patternMiner(8, 300, 4), desc: "Pattern miner (8,300)" },
  { name: "pattern-miner-6x150", fn: patternMiner(6, 150, 3), desc: "Pattern miner (6,150)" },
  { name: "run-length-300", fn: runLength(300, 4), desc: "Phân tích streak hiện tại" },
  { name: "ewma-0.15", fn: ewmaMajority(0.15), desc: "EWMA majority α=0.15" },
  { name: "ewma-0.30", fn: ewmaMajority(0.30), desc: "EWMA majority α=0.30 (nhanh)" },
  { name: "bayes-beta-100", fn: bayesBeta(100, 0.02), desc: "Bayesian Beta-Binomial 100" },
  { name: "mean-revert-30", fn: meanRevert(30, 0.65), desc: "Mean revert nếu lệch ≥65%" },
];
