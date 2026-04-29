# Tele68 Chẵn/Lẻ — Auto Predictor

App Node.js tự động:

- Fetch dữ liệu từ API Tele68 mỗi vài giây và lưu tối đa **6000 phiên**.
- Backtest **17 thuật toán dự đoán** trên cửa sổ N phiên gần nhất.
- Tự chọn thuật toán có **chuỗi sai dài nhất nhỏ nhất** (ưu tiên ≤ 2), tiebreak theo độ chính xác.
- Khi thuật toán đang sai 2 phiên liên tiếp → **tự đảo dự đoán** (cờ "HÚP") để tránh sai phiên thứ 3.
- Dashboard real-time tại `/`.

## Chạy local

```bash
cd railway-app
npm install
npm start
# mở http://localhost:3000
```

## Deploy lên Railway

### 1. Push lên GitHub

Tạo repo mới (ví dụ `tele68-predictor`) rồi:

```bash
cd railway-app
git init
git add .
git commit -m "init"
git branch -M main
git remote add origin https://github.com/<USER>/tele68-predictor.git
git push -u origin main
```

> Có thể chỉ push **nội dung folder `railway-app/`** lên 1 repo riêng, KHÔNG cần push cả monorepo.

### 2. Tạo project trên Railway

1. Vào [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo** → chọn repo vừa tạo.
2. Railway sẽ auto detect Node.js (qua `package.json`) và chạy `node src/server.js`.
3. Vào tab **Settings** → **Networking** → bấm **Generate Domain** để có URL public.
4. (Khuyến nghị) Vào **Settings** → **Volumes** → **Add Volume**, mount path `/app/data` để giữ dữ liệu giữa các lần deploy.

### 3. Biến môi trường (tuỳ chọn)

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT` | `3000` | Cổng HTTP (Railway tự set) |
| `API_URL` | URL Tele68 mặc định | Đổi nếu API khác |
| `POLL_INTERVAL_MS` | `5000` | Khoảng thời gian giữa 2 lần fetch (ms) |
| `MAX_SESSIONS` | `6000` | Số phiên tối đa lưu |
| `EVAL_WINDOW` | `500` | Số phiên gần nhất dùng để đánh giá thuật toán |
| `DATA_DIR` | `data` | Thư mục lưu file `sessions.json` |

## Endpoints

- `GET /` — Dashboard real-time
- `GET /api/health` — Trạng thái fetcher
- `GET /api/sessions?limit=100` — Lịch sử phiên đã thu thập
- `GET /api/algorithms` — Bảng xếp hạng tất cả thuật toán
- `GET /api/predict` — Dự đoán phiên tiếp theo (kèm thuật toán đang dùng + flag "HÚP")
- `GET /api/predictions` — Log các dự đoán đã ra + đối chiếu kết quả thực tế

## Logic ưu tiên (rule "húp")

1. Đánh giá tất cả 17 thuật toán trên `EVAL_WINDOW` phiên gần nhất.
2. Sort theo: **maxMissStreak ↑ → accuracy ↓ → số phép thử ↓**.
3. Lấy thuật toán đứng đầu, sinh dự đoán cho phiên kế tiếp.
4. Nếu thuật toán đó **đang sai ≥ 2 phiên liên tiếp** → **đảo dự đoán** (badge `HUP`).
5. Nếu `maxMissStreak ≤ 2` và `accuracy ≥ 55%` → badge `GOOD` (tin cậy cao, cứ vào).
