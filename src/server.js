import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSessions, mergeSessions, saveSessionsDebounced, MAX_SESSIONS } from "./storage.js";
import { pickBestAndPredict, evaluateAll } from "./evaluator.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ====== Config ======
const PORT = Number(process.env.PORT || 3000);
const API_URL =
  process.env.API_URL ||
  "https://wcl.tele68.com/v1/chanlefull/sessions?cp=R&cl=R&pf=web&at=4b6ed8e32adf4d6934dce4007b3dbe66";
const POLL_INTERVAL_MS = Number(process.env.POLL_INTERVAL_MS || 5000);
const EVAL_WINDOW = Number(process.env.EVAL_WINDOW || 500);

// ====== State ======
let sessions = loadSessions(); // sort id desc
let lastFetchAt = null;
let lastFetchOk = false;
let lastFetchError = null;
let predictionLog = []; // [{ atSessionId, predicted, flipped, strategy, actualNext, hit }]

console.log(`[boot] loaded ${sessions.length} sessions from disk, max=${MAX_SESSIONS}`);

// ====== Polling fetcher ======
async function fetchOnce() {
  try {
    const res = await fetch(API_URL, {
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Tele68-Predictor) Node.js fetch",
        Accept: "application/json",
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data?.list) ? data.list : [];
    const incoming = list.map((s) => ({
      id: s.id,
      _id: s._id,
      resultTruyenThong: s.resultTruyenThong, // "chan" | "le"
      resultVi: s.resultVi,
      dices: s.dices,
    }));

    const prevTopId = sessions[0]?.id ?? null;
    const { merged, added } = mergeSessions(sessions, incoming);
    sessions = merged;
    if (added > 0) saveSessionsDebounced(sessions);

    // Nếu có phiên mới, log prediction (đã tính trên dữ liệu ngay TRƯỚC phiên đó)
    // và đối chiếu actual luôn cho từng phiên mới — không bỏ sót cái nào.
    if (prevTopId !== null && sessions[0]?.id > prevTopId) {
      logAndReconcileForNewSessions(prevTopId);
    }

    lastFetchAt = new Date().toISOString();
    lastFetchOk = true;
    lastFetchError = null;
    if (added > 0) {
      console.log(`[fetch] +${added} new (total=${sessions.length})`);
    }
  } catch (err) {
    lastFetchAt = new Date().toISOString();
    lastFetchOk = false;
    lastFetchError = err.message;
    console.error("[fetch] error:", err.message);
  }
}

/**
 * Với mỗi phiên mới (id > prevTopId), tính prediction dùng đúng history TRƯỚC
 * phiên đó (không "leak" kết quả tương lai) → log kèm actual + hit luôn.
 * Cách này đảm bảo:
 *   - Mỗi phiên mới về đều có 1 dòng log (kể cả khi 1 lần fetch nhặt được nhiều phiên).
 *   - Prediction LUÔN dùng dữ liệu mới nhất tại thời điểm phiên đó "phát sinh".
 */
function logAndReconcileForNewSessions(prevTopId) {
  const newOnes = sessions
    .filter((s) => s.id > prevTopId)
    .sort((a, b) => a.id - b.id);

  // Base history = các phiên có id <= prevTopId, theo thời gian tăng dần.
  const baseHistory = sessions
    .filter((s) => s.id <= prevTopId)
    .sort((a, b) => a.id - b.id)
    .map((s) => s.resultTruyenThong)
    .filter((x) => x === "chan" || x === "le");

  for (const s of newOnes) {
    if (baseHistory.length >= 30) {
      const result = pickBestAndPredict(baseHistory, EVAL_WINDOW);
      if (result.prediction) {
        const hit = result.prediction === s.resultTruyenThong;
        predictionLog.push({
          atSessionId: s.id,
          createdAt: new Date().toISOString(),
          predicted: result.prediction,
          flipped: result.flipped,
          strategy: result.best?.name ?? null,
          confidence: result.confidence,
          confidenceLabel: result.confidenceLabel,
          actualNext: s.resultTruyenThong,
          hit,
        });
      }
    }
    if (s.resultTruyenThong === "chan" || s.resultTruyenThong === "le") {
      baseHistory.push(s.resultTruyenThong);
    }
  }
  if (predictionLog.length > 200) {
    predictionLog.splice(0, predictionLog.length - 200);
  }
}

setInterval(fetchOnce, POLL_INTERVAL_MS);
fetchOnce();

// ====== Helpers cho prediction ======
function getHistoryAsc() {
  // sessions đang sort desc -> đảo lại
  return sessions
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((s) => s.resultTruyenThong)
    .filter((x) => x === "chan" || x === "le");
}

function currentPrediction() {
  const history = getHistoryAsc();
  return pickBestAndPredict(history, EVAL_WINDOW);
}

// ====== HTTP API ======
const app = express();
app.use(express.json());

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    sessions: sessions.length,
    lastFetchAt,
    lastFetchOk,
    lastFetchError,
  });
});

app.get("/api/sessions", (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 100, sessions.length);
  res.json({
    total: sessions.length,
    max: MAX_SESSIONS,
    list: sessions.slice(0, limit),
  });
});

app.get("/api/algorithms", (req, res) => {
  const history = getHistoryAsc();
  if (history.length < 30) {
    return res.json({ ranked: [], message: "Đang tích dữ liệu, cần ít nhất ~30 phiên." });
  }
  const ranked = evaluateAll(history, EVAL_WINDOW);
  res.json({
    historySize: history.length,
    evalWindow: Math.min(EVAL_WINDOW, history.length - 1),
    ranked,
  });
});

app.get("/api/predict", (req, res) => {
  const history = getHistoryAsc();
  if (history.length < 30) {
    return res.json({
      ready: false,
      message: "Đang tích dữ liệu, cần ít nhất ~30 phiên.",
      collected: history.length,
    });
  }
  const result = currentPrediction();
  const last10 = sessions.slice(0, 10).map((s) => ({
    id: s.id,
    result: s.resultTruyenThong,
  }));
  // Priority dựa trên ĐỘ TIN CẬY:
  //   HUP   = ăn đậm (confidence >= 75)
  //   TOT   = nên đánh (60-74)
  //   THUONG= bình thường (<60)
  // Cờ flipped hiển thị riêng dưới dạng tag "ĐẢO" (bẻ cầu sau 2 phiên sai).
  let priority = "THUONG";
  if (result.confidence >= 75) priority = "HUP";
  else if (result.confidence >= 60) priority = "TOT";

  res.json({
    ready: true,
    historySize: history.length,
    lastSessionId: sessions[0]?.id ?? null,
    last10,
    prediction: result.prediction,
    flipped: result.flipped,
    reason: result.reason,
    priority,
    best: result.best,
    voters: result.voters || [],
    confidence: result.confidence,
    confidenceLabel: result.confidenceLabel,
    confidenceBreakdown: result.confidenceBreakdown,
  });
});

app.get("/api/predictions", (req, res) => {
  res.json({
    log: predictionLog.slice().reverse(),
  });
});

app.use(express.static(path.join(__dirname, "..", "public")));

app.listen(PORT, () => {
  console.log(`[server] listening on :${PORT}`);
  console.log(`[server] dashboard: http://localhost:${PORT}/`);
});
