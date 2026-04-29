import fs from "node:fs";
import path from "node:path";

const DATA_DIR = process.env.DATA_DIR || path.resolve("data");
const DATA_FILE = path.join(DATA_DIR, "sessions.json");
export const MAX_SESSIONS = Number(process.env.MAX_SESSIONS || 6000);

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function loadSessions() {
  try {
    ensureDir();
    if (!fs.existsSync(DATA_FILE)) return [];
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr;
  } catch (err) {
    console.error("[storage] load error:", err.message);
    return [];
  }
}

let saveTimer = null;
export function saveSessionsDebounced(sessions) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      ensureDir();
      const tmp = DATA_FILE + ".tmp";
      fs.writeFileSync(tmp, JSON.stringify(sessions));
      fs.renameSync(tmp, DATA_FILE);
    } catch (err) {
      console.error("[storage] save error:", err.message);
    }
  }, 500);
}

/**
 * Merge mới + cũ, dedupe theo id, sort id desc (mới nhất ở đầu),
 * cắt còn MAX_SESSIONS.
 */
export function mergeSessions(existing, incoming) {
  const map = new Map();
  for (const s of existing) map.set(s.id, s);
  let added = 0;
  for (const s of incoming) {
    if (!map.has(s.id)) {
      added++;
    }
    map.set(s.id, s);
  }
  const merged = Array.from(map.values()).sort((a, b) => b.id - a.id);
  if (merged.length > MAX_SESSIONS) merged.length = MAX_SESSIONS;
  return { merged, added };
}
