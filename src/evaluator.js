import { STRATEGIES } from "./strategies.js";

const ENSEMBLE_NAMES = ["ensemble-top3", "ensemble-top5"];

/**
 * Backtest 1 strategy thường (không phải ensemble).
 */
export function backtest(history, fn, windowSize = null) {
  const start = windowSize ? Math.max(1, history.length - windowSize) : 1;
  let total = 0;
  let hits = 0;
  let curMissStreak = 0;
  let maxMissStreak = 0;
  let curHitStreak = 0;
  let maxHitStreak = 0;
  const results = [];

  for (let i = start; i < history.length; i++) {
    const past = history.slice(0, i);
    const pred = fn(past);
    if (!pred) continue;
    const actual = history[i];
    const hit = pred === actual;
    total++;
    if (hit) {
      hits++;
      curHitStreak++;
      curMissStreak = 0;
      if (curHitStreak > maxHitStreak) maxHitStreak = curHitStreak;
    } else {
      curMissStreak++;
      curHitStreak = 0;
      if (curMissStreak > maxMissStreak) maxMissStreak = curMissStreak;
    }
    results.push(hit);
  }

  let currentMissStreak = 0;
  for (let i = results.length - 1; i >= 0; i--) {
    if (results[i] === false) currentMissStreak++;
    else break;
  }

  const accuracy = total === 0 ? 0 : hits / total;
  return { total, hits, accuracy, maxMissStreak, maxHitStreak, currentMissStreak };
}

/**
 * Backtest ENSEMBLE online:
 * - Tại mỗi phiên i, mỗi base strategy đưa ra dự đoán dựa trên history[0..i].
 * - Mỗi strategy có "recent accuracy" tính trên RECENT_WINDOW phiên dự đoán
 *   gần nhất của chính nó.
 * - Vote có trọng số = max(0, recentAcc - 0.5). Strategy nào < 50% bị loại
 *   khỏi vote (tránh dự đoán ngược).
 * - Lấy top K theo recent accuracy để vote.
 * - Nếu không có ai vote -> fallback theo cầu (followLast).
 */
export function backtestEnsemble(history, topK = 5, recentWindow = 50, evalWindow = 500) {
  const start = Math.max(1, history.length - evalWindow);
  // Khởi tạo state cho từng strategy
  const state = STRATEGIES.map((s) => ({
    name: s.name,
    fn: s.fn,
    recent: [], // mảng boolean kết quả gần đây
  }));

  let total = 0,
    hits = 0;
  let curMiss = 0,
    maxMiss = 0,
    curHit = 0,
    maxHit = 0;
  const results = [];

  for (let i = start; i < history.length; i++) {
    const past = history.slice(0, i);
    const actual = history[i];

    // Mỗi strategy dự đoán + cập nhật state SAU khi thấy actual
    const preds = state.map((s) => {
      const p = s.fn(past);
      const recentAcc =
        s.recent.length === 0
          ? 0.5
          : s.recent.reduce((a, b) => a + (b ? 1 : 0), 0) / s.recent.length;
      return { name: s.name, pred: p, recentAcc };
    });

    // Lọc: chỉ những strategy có pred + recentAcc >= 0.5
    const eligible = preds.filter((p) => p.pred && p.recentAcc >= 0.5);
    eligible.sort((a, b) => b.recentAcc - a.recentAcc);
    const top = eligible.slice(0, topK);

    let ensemblePred = null;
    if (top.length > 0) {
      let scoreC = 0,
        scoreL = 0;
      for (const t of top) {
        const w = Math.max(0.01, t.recentAcc - 0.5);
        if (t.pred === "chan") scoreC += w;
        else scoreL += w;
      }
      ensemblePred = scoreC >= scoreL ? "chan" : "le";
      if (scoreC === scoreL) ensemblePred = past[past.length - 1] || "chan";
    } else {
      // fallback
      ensemblePred = past[past.length - 1] || "chan";
    }

    const hit = ensemblePred === actual;
    total++;
    if (hit) {
      hits++;
      curHit++;
      curMiss = 0;
      if (curHit > maxHit) maxHit = curHit;
    } else {
      curMiss++;
      curHit = 0;
      if (curMiss > maxMiss) maxMiss = curMiss;
    }
    results.push(hit);

    // Update state cho từng base strategy
    for (let k = 0; k < state.length; k++) {
      const p = preds[k].pred;
      if (!p) continue;
      const ok = p === actual;
      state[k].recent.push(ok);
      if (state[k].recent.length > recentWindow) state[k].recent.shift();
    }
  }

  let currentMissStreak = 0;
  for (let i = results.length - 1; i >= 0; i--) {
    if (results[i] === false) currentMissStreak++;
    else break;
  }

  const accuracy = total === 0 ? 0 : hits / total;
  return {
    total,
    hits,
    accuracy,
    maxMissStreak: maxMiss,
    maxHitStreak: maxHit,
    currentMissStreak,
    state, // dùng để dự đoán phiên kế tiếp
    topK,
  };
}

/**
 * Sinh dự đoán phiên kế từ ensemble đã warm-up state.
 */
function ensemblePredict(history, state, topK) {
  const past = history;
  const preds = state.map((s) => {
    const p = s.fn(past);
    const recentAcc =
      s.recent.length === 0
        ? 0.5
        : s.recent.reduce((a, b) => a + (b ? 1 : 0), 0) / s.recent.length;
    return { name: s.name, pred: p, recentAcc };
  });
  const eligible = preds.filter((p) => p.pred && p.recentAcc >= 0.5);
  eligible.sort((a, b) => b.recentAcc - a.recentAcc);
  const top = eligible.slice(0, topK);

  if (top.length === 0) {
    return {
      pred: past[past.length - 1] || "chan",
      voters: [],
    };
  }
  let scoreC = 0,
    scoreL = 0;
  const voters = [];
  for (const t of top) {
    const w = Math.max(0.01, t.recentAcc - 0.5);
    if (t.pred === "chan") scoreC += w;
    else scoreL += w;
    voters.push({ name: t.name, pred: t.pred, recentAcc: t.recentAcc, weight: w });
  }
  let pred = scoreC >= scoreL ? "chan" : "le";
  if (scoreC === scoreL) pred = past[past.length - 1] || "chan";
  return { pred, voters };
}

/**
 * Đánh giá tất cả strategies + ensemble.
 * Sort:
 *   1. maxMissStreak nhỏ hơn TỐT HƠN (ưu tiên kẹp ≤ 2)
 *   2. accuracy cao hơn TỐT HƠN
 *   3. total nhiều hơn (đáng tin)
 */
export function evaluateAll(history, windowSize = 500) {
  const baseResults = STRATEGIES.map(({ name, fn, desc }) => {
    const stats = backtest(history, fn, windowSize);
    return { name, desc, kind: "base", ...stats };
  }).filter((r) => r.total >= 20);

  const ens3 = backtestEnsemble(history, 3, 50, windowSize);
  const ens5 = backtestEnsemble(history, 5, 50, windowSize);

  const ensembleResults = [
    {
      name: "ensemble-top3",
      desc: "Vote top 3 theo accuracy 50 phiên gần",
      kind: "ensemble",
      total: ens3.total,
      hits: ens3.hits,
      accuracy: ens3.accuracy,
      maxMissStreak: ens3.maxMissStreak,
      maxHitStreak: ens3.maxHitStreak,
      currentMissStreak: ens3.currentMissStreak,
      _state: ens3.state,
      _topK: 3,
    },
    {
      name: "ensemble-top5",
      desc: "Vote top 5 theo accuracy 50 phiên gần",
      kind: "ensemble",
      total: ens5.total,
      hits: ens5.hits,
      accuracy: ens5.accuracy,
      maxMissStreak: ens5.maxMissStreak,
      maxHitStreak: ens5.maxHitStreak,
      currentMissStreak: ens5.currentMissStreak,
      _state: ens5.state,
      _topK: 5,
    },
  ].filter((r) => r.total >= 20);

  const results = [...baseResults, ...ensembleResults];
  results.sort((a, b) => {
    if (a.maxMissStreak !== b.maxMissStreak) return a.maxMissStreak - b.maxMissStreak;
    if (a.accuracy !== b.accuracy) return b.accuracy - a.accuracy;
    return b.total - a.total;
  });
  return results;
}

/**
 * Tính độ tin cậy 0-100 cho dự đoán hiện tại.
 * 5 thành phần:
 *   - accuracy : % đúng của thuật toán đang chọn (trên backtest)
 *   - sample   : cỡ mẫu (càng nhiều dự đoán đã backtest → càng đáng tin)
 *   - stability: 1 - maxMissStreak/8 (chuỗi sai max càng nhỏ → càng ổn)
 *   - agreement: tỉ lệ TOP 5 thuật toán base đồng ý với prediction
 *   - momentum : 1 - currentMissStreak/5 (đang sai liên tiếp → giảm tin)
 *                HÚP được cộng 0.2 vì là chiến thuật cắt lỗ chủ động.
 */
function computeConfidence({ history, ranked, best, prediction, flipped }) {
  const acc = best.accuracy ?? 0.5;
  const sample = Math.min((best.total || 0) / 300, 1);
  const stability = Math.max(0, 1 - (best.maxMissStreak || 0) / 8);

  // Top-5 base strategies by backtest accuracy → check đồng thuận với prediction
  const baseRanked = ranked.filter((r) => r.kind === "base");
  const byAcc = baseRanked.slice().sort((a, b) => b.accuracy - a.accuracy).slice(0, 5);
  let agreeCount = 0;
  let validCount = 0;
  for (const r of byAcc) {
    const stratObj = STRATEGIES.find((s) => s.name === r.name);
    if (!stratObj) continue;
    const p = stratObj.fn(history);
    if (!p) continue;
    validCount++;
    if (p === prediction) agreeCount++;
  }
  const agreement = validCount === 0 ? 0.5 : agreeCount / validCount;

  let momentum = Math.max(0, 1 - (best.currentMissStreak || 0) / 5);
  if (flipped) momentum = Math.min(1, momentum + 0.2);

  const raw =
    0.35 * acc +
    0.15 * sample +
    0.2 * stability +
    0.2 * agreement +
    0.1 * momentum;
  const confidence = Math.round(Math.max(0, Math.min(1, raw)) * 100);

  let label = "Thấp";
  if (confidence >= 75) label = "Cao";
  else if (confidence >= 60) label = "Trung bình";

  return {
    confidence,
    label,
    breakdown: {
      accuracy: +(acc * 100).toFixed(1),
      sample: Math.round(sample * 100),
      stability: Math.round(stability * 100),
      agreement: Math.round(agreement * 100),
      agreementCount: `${agreeCount}/${validCount}`,
      momentum: Math.round(momentum * 100),
    },
  };
}

/**
 * Chọn strategy tốt nhất + sinh dự đoán cho phiên tiếp theo.
 * Logic HÚP: nếu strategy đang sai >= 2, tự đảo dự đoán.
 */
export function pickBestAndPredict(history, windowSize = 500) {
  const ranked = evaluateAll(history, windowSize);
  if (ranked.length === 0) {
    return {
      ranked: [],
      best: null,
      prediction: null,
      flipped: false,
      reason: "Chưa đủ dữ liệu",
      voters: [],
      confidence: 0,
      confidenceLabel: "Thấp",
      confidenceBreakdown: null,
    };
  }
  // Lấy dự đoán từ best; nếu null (vd markov bị tied / không có pattern khớp),
  // tự động chuyển xuống strategy kế tiếp trong ranking đến khi có dự đoán.
  let best = null;
  let rawPred = null;
  let voters = [];
  let fallbackDepth = 0;
  for (const cand of ranked) {
    if (cand.kind === "ensemble") {
      const r = ensemblePredict(history, cand._state, cand._topK);
      if (r.pred) {
        best = cand;
        rawPred = r.pred;
        voters = r.voters;
        break;
      }
    } else {
      const stratObj = STRATEGIES.find((s) => s.name === cand.name);
      const p = stratObj ? stratObj.fn(history) : null;
      if (p) {
        best = cand;
        rawPred = p;
        break;
      }
    }
    fallbackDepth++;
  }
  // Trường hợp cực hiếm: KHÔNG strategy nào ra dự đoán → ép dùng followLast
  if (!best) {
    best = ranked[0];
    rawPred = history[history.length - 1] || "chan";
  }

  let flipped = false;
  let prediction = rawPred;
  let reason = `Theo ${best.kind === "ensemble" ? "ensemble" : "thuật toán"} ${best.name}`;
  if (fallbackDepth > 0) {
    reason += ` (fallback từ rank #1, +${fallbackDepth})`;
  }
  if (rawPred && best.currentMissStreak >= 2) {
    prediction = rawPred === "chan" ? "le" : "chan";
    flipped = true;
    reason = `Đang sai ${best.currentMissStreak} phiên → ĐẢO (bẻ cầu)`;
  }

  const conf = prediction
    ? computeConfidence({ history, ranked, best, prediction, flipped })
    : { confidence: 0, label: "Thấp", breakdown: null };

  // Strip internal state from output
  const cleanRanked = ranked.map(({ _state, _topK, ...rest }) => rest);
  const cleanBest = (() => {
    const { _state, _topK, ...rest } = best;
    return { ...rest, rawPrediction: rawPred };
  })();

  return {
    ranked: cleanRanked,
    best: cleanBest,
    prediction,
    flipped,
    reason,
    voters,
    confidence: conf.confidence,
    confidenceLabel: conf.label,
    confidenceBreakdown: conf.breakdown,
  };
}

export { ENSEMBLE_NAMES };
