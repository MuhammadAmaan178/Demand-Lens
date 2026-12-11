# DemandLens — Retail Demand Forecasting & Inventory Intelligence

DemandLens is a full-stack retail demand forecasting, anomaly detection, and inventory replenishment system built on the Walmart M5 dataset for **Store `CA_1`** (displayed in the UI as **Store 01 · California**, covering **3,049** items across `FOODS`, `HOUSEHOLD`, and `HOBBIES`).

It pairs two pre-trained **LightGBM** models (`H7` 7-day horizon and `H28` 28-day horizon) with a Flask REST API and a React + Vite + Tailwind CSS dashboard.

---

## 1. Time Windows & Data Policy

- **Validation Window (`2016-03-28` to `2016-04-24`):** Used for model accuracy evaluation (`WAPE`, `MAE`, `RMSE`), actual-vs-forecast comparisons, and v2 historical anomaly detection.
- **Live / Forward Test Window (`2016-04-25` to `2016-05-22`):** Treated strictly as forward-looking live data (`CA_1_test_basic.parquet`). The backend forward pipeline (`backend/test_pipeline.py`) never reads test `sales` and never computes test accuracy or residual metrics; it generates forward `H7` / `H28` projections from `today + 1` using prior known history (`<= 2016-04-24`), carried-forward `sell_price`, and calendar features.

---

## 2. Repository Structure

```text
DemandLens/
├── README.md                  # Project overview, API summary, setup & run guide
├── .gitignore                 # Ignores local envs, caches, build output, and qa_run/
├── LICENSE                    # MIT License
├── backend/                   # Python Flask REST API & ML inference pipeline
│   ├── app.py                 # Flask server (port 5000, debug=False by default)
│   ├── config.py              # Artifact path resolution & startup validation
│   ├── features.py            # Feature engineering for live item forecasts
│   ├── loader.py              # Startup model/dataset loader & v2 schema guard
│   ├── reorder.py             # Safety stock, reorder point & risk engine
│   ├── test_pipeline.py       # Forward-only test feature & aggregation pipeline
│   ├── requirements.txt       # Pinned Python dependencies
│   ├── test_phase2.py .. 5.py # Backend phase verification test suites
│   ├── data/                  # Tracked validation/test parquets, CSVs & feature lists
│   └── models/                # Tracked LightGBM models (lightgbm_h7.joblib, lightgbm_h28.joblib)
├── frontend/                  # React + Vite + Tailwind CSS dashboard (port 3000)
│   ├── index.html             # App entry HTML with inline SVG icon
│   ├── package.json           # Frontend dependencies and Vite scripts
│   ├── vite.config.js         # Vite dev server config (port 3000)
│   ├── tailwind.config.js     # Tailwind CSS theme configuration
│   └── src/
│       ├── api.js             # Centralized API client (VITE_API_BASE_URL)
│       ├── App.jsx            # Router, shared state & scroll-boundary tab transitions
│       ├── components/        # Layout shell (sidebar, header, API status banner)
│       ├── pages/             # ForecastExplorer, AnomaliesPage, ReorderPage
│       └── utils/             # Date clamping, currency/unit formatters & constants
├── demo/                      # Project demo links (demo/README.md)
│   └── README.md              # Links to demo video and LinkedIn post
├── report/                    # Final project report
│   └── DemandLens Project Report.pdf
└── notebooks/                 # Research & training notebooks (DLens_01..10)
```

---

## Project Report & Demo

- **Project Report:** [DemandLens Project Report.pdf](report/DemandLens%20Project%20Report.pdf)
- **Demo Links Page:** [demo/README.md](demo/README.md)
- **Demo Video (Google Drive):** https://drive.google.com/file/d/1jNj3cfNkmICrdV_wvOBpvlUxuoJbC2-y/view?usp=sharing
- **LinkedIn Project Post:** https://lnkd.in/p/gjKikXhj

---

## 3. Core Dashboard Views & APIs

### A. Forecast (`ForecastExplorer`)
- **Live Forecast (Test):** Displays recent known history (`<= 24 Apr 2016`) alongside forward `H7` (7-day) and `H28` (28-day) projections starting at `today + 1`, with no test actuals or evaluation metrics.
- **Validation Accuracy:** Compares actual daily sales against `H7` and `H28` predictions across `2016-03-28`..`2016-04-24` with item-level `WAPE`, `MAE`, `RMSE`, and a 7-day-lag baseline toggle.
- **Controls & Readouts:** Category selector (`All`, `Food`, `Household`, `Hobbies`), Seller pills (`All`, `Slow`, `Medium`, `Fast`), Horizon switcher (`H7`, `H28`, `Both`), strictly clamped `Today` date inputs, and two-line `$` + muted `units` readouts.
- **Endpoints:** `GET /api/forecast/test`, `GET /api/forecast/category`, `GET /api/forecast`.

### B. Anomalies (`AnomaliesPage` — v2 Method)
- **Seller-Group Thresholds:** Uses K-Means (`K = 3`: `Slow Sellers`, `Medium Sellers`, `Fast Sellers` learned on training data) with group-specific error limits defined as `max(3 * std(residual), 3.0)` units (loaded live from `group_thresholds.csv` via `GET /api/anomaly-thresholds`). No Isolation Forest or Hierarchical clustering is used.
- **11-Column Validation Schema:** `anomalies_validation.parquet` stores `item_id`, `date`, `sales`, `forecast`, `residual`, `group`, `threshold`, `is_anomaly`, `direction` (`spike` / `drop`), `severity`, and `reason` (`Price change`, `Event`, `SNAP day`, `Unexplained` — *the reasons are hints, not proof*).
- **Features:** Top threshold explanation card, API-backed summary cards, Group and Direction pill filters, Reason dropdown, item search/chart with red anomaly markers and row-click day highlighting, and severity-descending sorting.
- **Endpoints:** `GET /api/anomaly-thresholds`, `GET /api/anomalies` (strictly `date <= today` within `2016-03-28`..`2016-04-24`, default `limit=100`, max `500`).

### C. Reorder (`ReorderPage`)
- **Live Replenishment Engine (`backend/reorder.py`):** Uses `H7` forecasts for `lead_time_days <= 7` and `H28` forecasts for `lead_time_days > 7` (`1..28` days), combined with per-item `typical_daily_error` from `item_error_spread.csv` and `review_days = 7`.
- **Outputs:** `safety_stock` (`1.65 * typical_daily_error * sqrt(lead_time_days)`), `reorder_point`, `days_of_stock_left`, `order_quantity`, and `risk` (`High` if `days_of_stock_left < lead_time_days`, `Medium` if `< lead_time_days + 3`, else `Low`).
- **Inputs:** Category/Seller/Item selector, `current_stock` (`>= 0`), `lead_time_days` (`1..28`), and clamped `Today` (`2016-03-28`..`2016-05-22`), with automatic debounced recalculation.
- **Endpoint:** `POST /api/reorder`.

### D. Health & Catalogue
- `GET /api/health` — Returns service readiness (`200` when models/data are loaded, `503` otherwise).
- `GET /api/items` — Returns all `3,049` Store `CA_1` items with department and seller group.

---

## 4. Setup & Running Locally

### Prerequisites
- **Python:** 3.12 recommended (for prebuilt wheels of `pandas==2.2.3`, `scikit-learn==1.6.1`, `lightgbm==4.6.0`, `pyarrow==23.0.1`)
- **Node.js:** 18+ and **npm** 9+

### 1. Start the Flask Backend
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1    # macOS/Linux: source venv/bin/activate
pip install -r requirements.txt
python app.py
```
- Runs on **`http://localhost:5000`** (`debug=False` by default; set `FLASK_DEBUG=true` only for local debugging).
- Verify readiness at `http://localhost:5000/api/health`.

### 2. Start the React Frontend
```powershell
cd frontend
npm install
npm run dev
```
- Runs on **`http://localhost:3000`** (Forecast view: `http://localhost:3000/forecast`).
- Optional `frontend/.env`: set `VITE_API_BASE_URL=http://localhost:5000/api` to point to a custom backend URL.
- Build for production with `npm run build`.

---

## 5. License

This project is licensed under the **MIT License** — see [LICENSE](LICENSE) for details.
