"""
DemandLens Flask Backend — Phase 5: Real Inventory & Reorder Intelligence API
Loads all pre-trained LightGBM models and prepared datasets once on startup.
Provides real item catalogue, live multi-horizon forecasting (H7 & H28),
real historical anomaly detection queries (H7 validation),
and live inventory replenishment & reorder advice engine.

Endpoints:
  - GET  /health (and /api/health) — Service health check
  - GET  /debug/status — Diagnostic report on model and dataset status
  - GET  /items  (and /api/items) — [Phase 3 Real] All 3,049 Store CA_1 items
  - GET  /forecast (and /api/forecast) — [Phase 3 Real] LightGBM H7 & H28 forecast
  - GET  /anomalies (and /api/anomalies) — [Phase 4 Real] H7 validation anomaly events
  - POST /reorder (and /api/reorder) — [Phase 5 Real] Live inventory reorder engine
"""

import logging
import numpy as np
import pandas as pd
from flask import Flask, jsonify, request
from flask_cors import CORS

# Import feature engineering and reorder business modules (logic untouched)
import features
import reorder
import test_pipeline

# Import DataRegistry for Phase 2 pre-trained models and datasets
from loader import registry
from config import resolve_file_path

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("DemandLens.App")

app = Flask(__name__)
CORS(app)

# Load all models and datasets once when the Flask application starts
startup_error = None
try:
    registry.load_all()
    logger.info("DemandLens Phase 2 models and datasets successfully loaded into memory.")
except Exception as err:
    startup_error = str(err)
    logger.error(f"Startup artifact loading failed: {err}")

# Load and index validation datasets once on startup for /forecast/last-month
df_val_h7 = None
df_val_h28 = None
val_h7_by_item = {}
val_h28_by_item = {}
cal_by_date = {}
anom_by_item = {}
overall_metrics_cache = None

# Category forecast state & cache
df_val_combined = None
val_row_diff = 0
category_forecast_cache = {}

# Test-data forecast state & cache (CA_1_test_basic.parquet, forward-only)
df_test_preds = None
test_preds_by_item = {}
test_forecast_cache = {}
TEST_MIN_DATE = "2016-04-25"
TEST_MAX_DATE = "2016-05-22"


def init_test_forecast():
    """
    Loads CA_1_test_basic.parquet and computes forward-only H7 and H28 predictions
    once via test_pipeline (without reading test actual sales).
    """
    global df_test_preds, test_preds_by_item
    if df_test_preds is not None or not registry.is_loaded:
        return
    test_path = resolve_file_path("CA_1_test_basic.parquet", "data")
    if not test_path.is_file():
        logger.warning(f"Test basic file not found at {test_path}")
        return
    raw_test_df = pd.read_parquet(test_path)
    df_test_preds = test_pipeline.predict_forward_test_data(
        raw_test_df,
        registry.df_history,
        registry.model_h7,
        registry.model_h28,
        registry.feature_lists,
        item_groups_df=registry.df_item_groups,
    )
    test_preds_by_item = {
        k: g.sort_values("date_dt").reset_index(drop=True)
        for k, g in df_test_preds.groupby("item_id", sort=False)
    }
    logger.info(f"Forward test pipeline initialized with {len(df_test_preds)} rows.")

def init_category_forecast():
    """
    Precomputes predictions for both H7 and H28 on all validation rows,
    aligns rows present in both files, merges item category and group,
    and caches the resulting table in memory for fast category/group aggregation.
    """
    global df_val_combined, val_row_diff
    if df_val_combined is not None:
        return
    if df_val_h7 is None or df_val_h28 is None or not registry.is_loaded:
        return
    try:
        val_row_diff = len(df_val_h7) - len(df_val_h28)
        feat_cols_7 = registry.feature_lists["features_7"]
        feat_cols_28 = registry.feature_lists["features_28"]
        item_cats = registry.feature_lists["item_categories"]

        # Predict H7 over all validation rows
        X7 = df_val_h7.copy()
        X7["wday_sin"] = np.sin(2 * np.pi * X7["wday"] / 7)
        X7["wday_cos"] = np.cos(2 * np.pi * X7["wday"] / 7)
        X7["month_sin"] = np.sin(2 * np.pi * X7["month"] / 12)
        X7["month_cos"] = np.cos(2 * np.pi * X7["month"] / 12)
        X7["item_id"] = pd.Categorical(X7["item_id"], categories=item_cats)
        pred_7 = np.clip(registry.model_h7.predict(X7[feat_cols_7]), 0, None)

        df_h7_subset = pd.DataFrame({
            "item_id": df_val_h7["item_id"],
            "date": df_val_h7["date_str"],
            "sales": df_val_h7["sales"].astype(int),
            "lag_7": df_val_h7["lag_7"],
            "pred_7": pred_7
        })

        # Predict H28 over all validation rows
        X28 = df_val_h28.copy()
        X28["wday_sin"] = np.sin(2 * np.pi * X28["wday"] / 7)
        X28["wday_cos"] = np.cos(2 * np.pi * X28["wday"] / 7)
        X28["month_sin"] = np.sin(2 * np.pi * X28["month"] / 12)
        X28["month_cos"] = np.cos(2 * np.pi * X28["month"] / 12)
        X28["item_id"] = pd.Categorical(X28["item_id"], categories=item_cats)
        pred_28 = np.clip(registry.model_h28.predict(X28[feat_cols_28]), 0, None)

        df_h28_subset = pd.DataFrame({
            "item_id": df_val_h28["item_id"],
            "date": df_val_h28["date_str"],
            "pred_28": pred_28
        })

        # Inner join to keep only rows present in BOTH files
        merged = pd.merge(df_h7_subset, df_h28_subset, on=["item_id", "date"], how="inner")
        merged["category"] = merged["item_id"].apply(lambda x: str(x).split("_")[0])

        if registry.df_item_groups is not None:
            merged = pd.merge(merged, registry.df_item_groups[["item_id", "group"]], on="item_id", how="left")
        else:
            merged["group"] = "Slow Sellers"

        df_val_combined = merged
        logger.info(
            f"Precomputed category forecast table initialized with {len(df_val_combined)} aligned rows "
            f"({val_row_diff} item-days dropped due to missing H28 history)."
        )
    except Exception as e:
        logger.error(f"Failed to precompute category forecast table: {e}", exc_info=True)

try:
    val_h7_path = resolve_file_path("ca1_h7_val.parquet", "data")
    val_h28_path = resolve_file_path("ca1_h28_val.parquet", "data")

    df_val_h7 = pd.read_parquet(val_h7_path)
    df_val_h7["item_id"] = df_val_h7["item_id"].astype(str)
    df_val_h7["date_str"] = pd.to_datetime(df_val_h7["date"]).dt.strftime("%Y-%m-%d")
    val_h7_by_item = {
        k: v.sort_values("date_str").reset_index(drop=True)
        for k, v in df_val_h7.groupby("item_id")
    }

    df_val_h28 = pd.read_parquet(val_h28_path)
    df_val_h28["item_id"] = df_val_h28["item_id"].astype(str)
    df_val_h28["date_str"] = pd.to_datetime(df_val_h28["date"]).dt.strftime("%Y-%m-%d")
    val_h28_by_item = {
        k: v.sort_values("date_str").reset_index(drop=True)
        for k, v in df_val_h28.groupby("item_id")
    }

    if registry.df_calendar is not None:
        for _, r in registry.df_calendar.iterrows():
            d_str = pd.to_datetime(r["date"]).strftime("%Y-%m-%d")
            cal_by_date[d_str] = r

    if registry.df_anomalies is not None:
        df_anom_copy = registry.df_anomalies.copy()
        df_anom_copy["item_id"] = df_anom_copy["item_id"].astype(str)
        df_anom_copy["date_str"] = pd.to_datetime(df_anom_copy["date"]).dt.strftime("%Y-%m-%d")
        for item_id, grp in df_anom_copy.groupby("item_id"):
            anom_by_item[item_id] = {row["date_str"]: row for _, row in grp.iterrows()}

    logger.info("Validation datasets for last-month forecast loaded and indexed successfully.")
    init_category_forecast()
except Exception as val_err:
    logger.error(f"Failed to load validation datasets: {val_err}", exc_info=True)


# =======================================================================
# 1. Root, Health & Diagnostic Endpoints (Phase 2)
# =======================================================================

@app.route("/", methods=["GET"])
def root():
    """
    Root entry point.
    Returns basic service status and links to the health endpoint.
    """
    return jsonify({
        "service": "DemandLens Backend",
        "status": "running",
        "message": "DemandLens API is running. Visit /api/health to check backend readiness.",
        "health_endpoint": "/api/health"
    }), 200


@app.route("/health", methods=["GET"])
@app.route("/api/health", methods=["GET"])
def health():
    """
    Health check endpoint.
    Reports 200 OK only when models and datasets are fully loaded.
    Reports 503 Service Unavailable if artifact loading has failed.
    """
    if not registry.is_loaded:
        return jsonify({
            "status": "not_ready",
            "service": "DemandLens Backend",
            "version": "1.0.0",
            "error": "Required models or datasets failed to load. See /debug/status for diagnosis."
        }), 503

    return jsonify({
        "status": "ok",
        "service": "DemandLens Backend",
        "version": "1.0.0",
        "artifacts": "loaded"
    }), 200


@app.route("/debug/status", methods=["GET"])
def debug_status():
    """
    Diagnostic status endpoint.
    Reports whether required models, datasets, and feature lists loaded successfully.
    Does NOT expose raw file contents or sensitive host filesystem paths.
    """
    summary = registry.get_status_summary()
    http_code = 200 if summary.get("status") == "ready" else 500
    return jsonify(summary), http_code


# =======================================================================
# Allowed pretend date range (Walmart M5 CA_1 Strict Validation period)
# =======================================================================
VALID_MIN_DATE = "2016-03-28"
VALID_MAX_DATE = "2016-04-24"


# =======================================================================
# 2. Real Store CA_1 Item Catalogue (Phase 3)
# =======================================================================

@app.route("/items", methods=["GET"])
@app.route("/api/items", methods=["GET"])
def get_items():
    """
    Returns the real list of all 3,049 Store CA_1 items with department and sales group.
    Populated directly from item_groups.csv loaded at startup.
    """
    if not registry.is_loaded:
        return jsonify({
            "error": "Backend models and datasets are not ready yet."
        }), 503

    return jsonify({
        "items": registry.items_list,
        "count": len(registry.items_list)
    }), 200


# =======================================================================
# 3. Real Forecast API (Phase 3)
# =======================================================================

@app.route("/forecast", methods=["GET"])
@app.route("/api/forecast", methods=["GET"])
def get_forecast():
    """
    Phase 3 Real Forecast API.
    Runs pre-trained LightGBM H7 and H28 models using features.build_features().
    Strictly protects against data leakage by filtering historical data to date <= today.
    """
    if not registry.is_loaded:
        return jsonify({
            "error": "Backend models and datasets are not ready yet."
        }), 503

    item_id = request.args.get("item_id")
    today = request.args.get("today")

    # 1. Parameter presence validation
    if not item_id:
        return jsonify({"error": "Missing required parameter: item_id"}), 400
    if not today:
        return jsonify({"error": "Missing required parameter: today"}), 400

    # 2. Item ID existence validation
    if item_id not in registry.unique_items_set:
        return jsonify({
            "error": f"Item '{item_id}' not found in Store CA_1 catalogue."
        }), 404

    # 3. Date format validation (YYYY-MM-DD)
    try:
        today_dt = pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    except Exception:
        return jsonify({
            "error": "Invalid date format for 'today'. Expected YYYY-MM-DD."
        }), 400

    # 4. Pretend date range validation (2016-03-28 to 2016-04-24)
    if today < VALID_MIN_DATE or today > TEST_MAX_DATE:
        return jsonify({
            "error": f"Date 'today' ({today}) is outside allowed period ({VALID_MIN_DATE} to {TEST_MAX_DATE})."
        }), 400

    try:
        # 5. Extract item history with strict Data Leakage Protection
        # Only historical records on or before 'today' are accessed
        item_hist = registry.df_history[
            (registry.df_history["item_id"] == item_id) &
            (pd.to_datetime(registry.df_history["date"]) <= today_dt)
        ].copy()

        if item_hist.empty:
            return jsonify({
                "error": f"No historical records found for item '{item_id}' on or before {today}."
            }), 404

        # 6. Construct future forecast dates (strictly day + 1 to day + horizon)
        future_dates_7 = [today_dt + pd.Timedelta(days=i) for i in range(1, 8)]
        future_dates_28 = [today_dt + pd.Timedelta(days=i) for i in range(1, 29)]

        # 7. Generate features and predict with 7-day model
        feat_7 = features.build_features(
            item_hist,
            registry.df_calendar,
            registry.feature_lists,
            horizon=7,
            future_dates=future_dates_7
        )
        cols_7 = registry.feature_lists["features_7"]
        raw_preds_7 = registry.model_h7.predict(feat_7[cols_7])
        preds_7 = np.clip(raw_preds_7, 0, None)

        # 8. Generate features and predict with 28-day model
        feat_28 = features.build_features(
            item_hist,
            registry.df_calendar,
            registry.feature_lists,
            horizon=28,
            future_dates=future_dates_28
        )
        cols_28 = registry.feature_lists["features_28"]
        raw_preds_28 = registry.model_h28.predict(feat_28[cols_28])
        preds_28 = np.clip(raw_preds_28, 0, None)

        # 9. Format historical actual sales (last 14 available days <= today)
        recent_hist = item_hist.sort_values("date").tail(14)
        history_list = [
            {
                "date": pd.to_datetime(row["date"]).strftime("%Y-%m-%d"),
                "sales": int(row["sales"]) if pd.notna(row["sales"]) and float(row["sales"]).is_integer() else round(float(row["sales"]), 1)
            }
            for _, row in recent_hist.iterrows()
        ]

        # 10. Format 7-day forecast
        forecast_7_list = [
            {
                "date": pd.to_datetime(row["date"]).strftime("%Y-%m-%d"),
                "value": round(float(val), 2)
            }
            for (_, row), val in zip(feat_7.iterrows(), preds_7)
        ]

        # 11. Format 28-day forecast
        forecast_28_list = [
            {
                "date": pd.to_datetime(row["date"]).strftime("%Y-%m-%d"),
                "value": round(float(val), 2)
            }
            for (_, row), val in zip(feat_28.iterrows(), preds_28)
        ]

        return jsonify({
            "item_id": item_id,
            "today": today,
            "history": history_list,
            "forecast_7": forecast_7_list,
            "forecast_28": forecast_28_list
        }), 200

    except Exception as e:
        logger.error(f"Error computing forecast for {item_id} at {today}: {e}", exc_info=True)
        return jsonify({
            "error": f"Failed to compute forecast: {str(e)}"
        }), 500


# =======================================================================
# 3b. Last Month Validation Forecast API
# =======================================================================

@app.route("/forecast/last-month/overall", methods=["GET"])
@app.route("/api/forecast/last-month/overall", methods=["GET"])
def get_forecast_last_month_overall():
    """
    Returns overall validation metrics across all items for both models.
    Cached in memory after first call.
    """
    global overall_metrics_cache
    if not registry.is_loaded or df_val_h7 is None or df_val_h28 is None:
        return jsonify({"error": "Backend models and validation datasets are not ready yet."}), 503

    if overall_metrics_cache is not None:
        return jsonify(overall_metrics_cache), 200

    try:
        feat_cols_7 = registry.feature_lists["features_7"]
        feat_cols_28 = registry.feature_lists["features_28"]
        item_cats = registry.feature_lists["item_categories"]

        # H7 predictions over all validation records
        X7 = df_val_h7.copy()
        X7["wday_sin"] = np.sin(2 * np.pi * X7["wday"] / 7)
        X7["wday_cos"] = np.cos(2 * np.pi * X7["wday"] / 7)
        X7["month_sin"] = np.sin(2 * np.pi * X7["month"] / 12)
        X7["month_cos"] = np.cos(2 * np.pi * X7["month"] / 12)
        X7["item_id"] = pd.Categorical(X7["item_id"], categories=item_cats)
        p7 = np.clip(registry.model_h7.predict(X7[feat_cols_7]), 0, None)

        act_7 = df_val_h7["sales"].values
        sum_act_7 = np.sum(act_7)
        wape_7 = round(float(np.sum(np.abs(act_7 - p7)) / sum_act_7 * 100), 2) if sum_act_7 > 0 else None
        mae_7 = round(float(np.mean(np.abs(act_7 - p7))), 2)
        rmse_7 = round(float(np.sqrt(np.mean((act_7 - p7) ** 2))), 2)

        # H28 predictions over all validation records
        X28 = df_val_h28.copy()
        X28["wday_sin"] = np.sin(2 * np.pi * X28["wday"] / 7)
        X28["wday_cos"] = np.cos(2 * np.pi * X28["wday"] / 7)
        X28["month_sin"] = np.sin(2 * np.pi * X28["month"] / 12)
        X28["month_cos"] = np.cos(2 * np.pi * X28["month"] / 12)
        X28["item_id"] = pd.Categorical(X28["item_id"], categories=item_cats)
        p28 = np.clip(registry.model_h28.predict(X28[feat_cols_28]), 0, None)

        act_28 = df_val_h28["sales"].values
        sum_act_28 = np.sum(act_28)
        wape_28 = round(float(np.sum(np.abs(act_28 - p28)) / sum_act_28 * 100), 2) if sum_act_28 > 0 else None
        mae_28 = round(float(np.mean(np.abs(act_28 - p28))), 2)
        rmse_28 = round(float(np.sqrt(np.mean((act_28 - p28) ** 2))), 2)

        overall_metrics_cache = {
            "items": registry.unique_item_count,
            "metrics": {
                "h7": {"wape": wape_7, "mae": mae_7, "rmse": rmse_7},
                "h28": {"wape": wape_28, "mae": mae_28, "rmse": rmse_28}
            }
        }
        return jsonify(overall_metrics_cache), 200

    except Exception as e:
        logger.error(f"Error computing overall validation metrics: {e}", exc_info=True)
        return jsonify({"error": f"Failed to compute overall metrics: {str(e)}"}), 500


@app.route("/forecast/last-month", methods=["GET"])
@app.route("/api/forecast/last-month", methods=["GET"])
def get_forecast_last_month():
    """
    Returns 28-day validation period details for a single item comparing
    real sales with H7 and H28 live predictions, metrics, anomaly status, and calendar data.
    """
    if not registry.is_loaded or df_val_h7 is None:
        return jsonify({"error": "Backend models and datasets are not ready yet."}), 503

    item_id = request.args.get("item_id", "").strip()
    if not item_id:
        return jsonify({"error": "Missing required parameter: item_id"}), 400

    if item_id not in registry.unique_items_set:
        return jsonify({"error": f"Item '{item_id}' not found in Store CA_1 catalogue."}), 404

    rows_7 = val_h7_by_item.get(item_id)
    if rows_7 is None or len(rows_7) == 0:
        return jsonify({"error": f"No validation records found for item '{item_id}'."}), 404

    rows_28 = val_h28_by_item.get(item_id)

    try:
        feat_cols_7 = registry.feature_lists["features_7"]
        feat_cols_28 = registry.feature_lists["features_28"]
        item_cats = registry.feature_lists["item_categories"]

        # Predict H7
        X7 = rows_7.copy()
        X7["wday_sin"] = np.sin(2 * np.pi * X7["wday"] / 7)
        X7["wday_cos"] = np.cos(2 * np.pi * X7["wday"] / 7)
        X7["month_sin"] = np.sin(2 * np.pi * X7["month"] / 12)
        X7["month_cos"] = np.cos(2 * np.pi * X7["month"] / 12)
        X7["item_id"] = pd.Categorical(X7["item_id"], categories=item_cats)
        p7_vals = np.clip(registry.model_h7.predict(X7[feat_cols_7]), 0, None)

        # Predict H28 (if rows exist)
        p28_dict = {}
        r28_dict = {}
        if rows_28 is not None and len(rows_28) > 0:
            X28 = rows_28.copy()
            X28["wday_sin"] = np.sin(2 * np.pi * X28["wday"] / 7)
            X28["wday_cos"] = np.cos(2 * np.pi * X28["wday"] / 7)
            X28["month_sin"] = np.sin(2 * np.pi * X28["month"] / 12)
            X28["month_cos"] = np.cos(2 * np.pi * X28["month"] / 12)
            X28["item_id"] = pd.Categorical(X28["item_id"], categories=item_cats)
            p28_vals = np.clip(registry.model_h28.predict(X28[feat_cols_28]), 0, None)
            for d_str, p_val, (_, r_val) in zip(rows_28["date_str"], p28_vals, rows_28.iterrows()):
                p28_dict[d_str] = p_val
                r28_dict[d_str] = r_val

        # Metadata
        dept = "_".join(item_id.split("_")[:2])
        group_val = "Slow Sellers"
        if registry.df_item_groups is not None:
            g_matches = registry.df_item_groups[registry.df_item_groups["item_id"] == item_id]
            if not g_matches.empty:
                group_val = str(g_matches.iloc[0]["group"])

        anom_dates = anom_by_item.get(item_id, {})

        days = []
        actuals_7 = []
        preds_7 = []
        actuals_28 = []
        preds_28 = []
        missing_h28_dates = []

        for (_, r7), p7 in zip(rows_7.iterrows(), p7_vals):
            d_str = r7["date_str"]
            actual = int(r7["sales"])
            p7_num = round(float(p7), 4)
            err_7 = round(float(p7_num - actual), 4)

            actuals_7.append(actual)
            preds_7.append(p7_num)

            p28 = p28_dict.get(d_str)
            if p28 is not None:
                p28_num = round(float(p28), 4)
                err_28 = round(float(p28_num - actual), 4)
                actuals_28.append(actual)
                preds_28.append(p28_num)
                r28_row = r28_dict.get(d_str)
                lag_28_val = int(r28_row["lag_28"]) if pd.notna(r28_row["lag_28"]) and float(r28_row["lag_28"]).is_integer() else (round(float(r28_row["lag_28"]), 2) if pd.notna(r28_row["lag_28"]) else None)
                rm_28_val = round(float(r28_row["rolling_mean_28"]), 2) if pd.notna(r28_row["rolling_mean_28"]) else None
            else:
                p28_num = None
                err_28 = None
                lag_28_val = None
                rm_28_val = None
                missing_h28_dates.append(d_str)

            cal_row = cal_by_date.get(d_str)
            weekday_name = str(cal_row["weekday"]) if cal_row is not None and pd.notna(cal_row["weekday"]) else pd.to_datetime(d_str).strftime("%A")
            event_name = str(cal_row["event_name_1"]) if cal_row is not None and pd.notna(cal_row["event_name_1"]) else None
            event_type = str(cal_row["event_type_1"]) if cal_row is not None and pd.notna(cal_row["event_type_1"]) else None
            snap_val = int(cal_row["snap_CA"]) if cal_row is not None and "snap_CA" in cal_row and pd.notna(cal_row["snap_CA"]) else int(r7["snap"])

            baseline_val = int(r7["lag_7"]) if pd.notna(r7["lag_7"]) and float(r7["lag_7"]).is_integer() else (round(float(r7["lag_7"]), 2) if pd.notna(r7["lag_7"]) else None)
            lag_7_val = baseline_val
            rm_7_val = round(float(r7["rolling_mean_7"]), 2) if pd.notna(r7["rolling_mean_7"]) else None

            sell_price_val = round(float(r7["sell_price"]), 2) if pd.notna(r7["sell_price"]) else None
            price_change_val = round(float(r7["price_change"]), 2) if pd.notna(r7["price_change"]) else None

            anom_row = anom_dates.get(d_str)
            if anom_row is not None:
                r_str = str(anom_row["reason"]) if pd.notna(anom_row["reason"]) else None
                if r_str and r_str.lower() in ("none", "nan"):
                    r_str = None
                anomaly_obj = {
                    "is_anomaly": bool(anom_row["is_anomaly"]),
                    "direction": str(anom_row["direction"]),
                    "reason": r_str,
                    "group": str(anom_row["group"]),
                    "residual": round(float(anom_row["residual"]), 2),
                    "threshold": round(float(anom_row["threshold"]), 2) if "threshold" in anom_row else None,
                    "severity": round(float(anom_row["severity"]), 2) if "severity" in anom_row else None,
                }
            else:
                anomaly_obj = None

            days.append({
                "date": d_str,
                "weekday": weekday_name,
                "actual": actual,
                "pred_7": p7_num,
                "pred_28": p28_num,
                "error_7": err_7,
                "error_28": err_28,
                "baseline": baseline_val,
                "sell_price": sell_price_val,
                "price_change": price_change_val,
                "snap": snap_val,
                "event_name": event_name,
                "event_type": event_type,
                "lag_7": lag_7_val,
                "rolling_mean_7": rm_7_val,
                "lag_28": lag_28_val,
                "rolling_mean_28": rm_28_val,
                "anomaly": anomaly_obj
            })

        # Metrics
        sum_act_7 = sum(actuals_7)
        act_7_arr = np.array(actuals_7, dtype=float)
        p7_arr = np.array(preds_7, dtype=float)
        wape_7 = round(float(np.sum(np.abs(act_7_arr - p7_arr)) / sum_act_7 * 100), 2) if sum_act_7 > 0 else None
        mae_7 = round(float(np.mean(np.abs(act_7_arr - p7_arr))), 2)
        rmse_7 = round(float(np.sqrt(np.mean((act_7_arr - p7_arr) ** 2))), 2)

        if len(actuals_28) > 0:
            sum_act_28 = sum(actuals_28)
            act_28_arr = np.array(actuals_28, dtype=float)
            p28_arr = np.array(preds_28, dtype=float)
            wape_28 = round(float(np.sum(np.abs(act_28_arr - p28_arr)) / sum_act_28 * 100), 2) if sum_act_28 > 0 else None
            mae_28 = round(float(np.mean(np.abs(act_28_arr - p28_arr))), 2)
            rmse_28 = round(float(np.sqrt(np.mean((act_28_arr - p28_arr) ** 2))), 2)
        else:
            wape_28 = None
            mae_28 = None
            rmse_28 = None

        notes = []
        if missing_h28_dates:
            notes.append(
                f"H28 model predictions are unavailable for {len(missing_h28_dates)} days "
                f"({min(missing_h28_dates)} to {max(missing_h28_dates)}) due to insufficient sales history."
            )

        return jsonify({
            "item_id": item_id,
            "department": dept,
            "group": group_val,
            "period": {
                "start": "2016-03-28",
                "end": "2016-04-24"
            },
            "days": days,
            "metrics": {
                "h7": {"wape": wape_7, "mae": mae_7, "rmse": rmse_7},
                "h28": {"wape": wape_28, "mae": mae_28, "rmse": rmse_28}
            },
            "notes": notes
        }), 200

    except Exception as e:
        logger.error(f"Error computing last-month forecast for {item_id}: {e}", exc_info=True)
        return jsonify({"error": f"Failed to compute last-month forecast: {str(e)}"}), 500


# =======================================================================
# 4. Real Anomaly Detection API (Phase 4)
# =======================================================================

@app.route("/anomalies", methods=["GET"])
@app.route("/api/anomalies", methods=["GET"])
def get_anomalies():
    """
    v2 Anomaly Detection API.
    Queries pre-computed H7 validation anomalies (is_anomaly == True) from anomalies_validation.parquet.
    Filters records up to and including 'today' (strictly no future leakage).
    Supports optional filters: item_id, group, direction, reason, and limit (default 100, max 500).
    Sorted by severity descending.
    """
    if not registry.is_loaded:
        return jsonify({
            "error": "Backend models and datasets are not ready yet."
        }), 503

    today = request.args.get("today")
    item_id = request.args.get("item_id", "").strip()
    group = request.args.get("group", "").strip()
    direction = request.args.get("direction", "").strip().lower()
    reason = request.args.get("reason", "").strip()
    raw_limit = request.args.get("limit", "100").strip()

    if not today:
        return jsonify({"error": "Missing required parameter: today"}), 400

    try:
        today_dt = pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    except Exception:
        return jsonify({
            "error": "Invalid date format for 'today'. Expected YYYY-MM-DD."
        }), 400

    if today < VALID_MIN_DATE or today > VALID_MAX_DATE:
        return jsonify({
            "error": f"Date 'today' ({today}) is outside allowed validation period ({VALID_MIN_DATE} to {VALID_MAX_DATE})."
        }), 400

    if item_id and item_id not in registry.unique_items_set:
        return jsonify({
            "error": f"Item '{item_id}' not found in Store CA_1 catalogue."
        }), 400

    valid_groups = {"Slow Sellers", "Medium Sellers", "Fast Sellers"}
    if group and group not in valid_groups:
        return jsonify({
            "error": f"Invalid group '{group}'. Allowed values: Slow Sellers, Medium Sellers, Fast Sellers."
        }), 400

    if direction and direction not in {"spike", "drop"}:
        return jsonify({
            "error": f"Invalid direction '{direction}'. Allowed values: spike, drop."
        }), 400

    try:
        limit = int(raw_limit)
        if limit < 1 or limit > 500:
            return jsonify({
                "error": "Invalid 'limit'. Must be an integer between 1 and 500."
            }), 400
    except ValueError:
        return jsonify({
            "error": "Invalid 'limit'. Must be an integer between 1 and 500."
        }), 400

    try:
        df = registry.df_flagged_anomalies
        mask = df["date_dt"] <= today_dt
        if item_id:
            mask = mask & (df["item_id"] == item_id)
        if group:
            mask = mask & (df["group"] == group)
        if direction:
            mask = mask & (df["direction"].astype(str).str.lower() == direction)
        if reason:
            mask = mask & (df["reason"].astype(str).str.lower() == reason.lower())

        filtered = df[mask].sort_values(
            by=["severity", "date", "item_id"],
            ascending=[False, False, True],
        )

        # Summary across all matching rows (before limit)
        group_counts = filtered["group"].astype(str).value_counts().to_dict()
        dir_counts = filtered["direction"].astype(str).str.lower().value_counts().to_dict()
        reason_counts = filtered["reason"].astype(str).value_counts().to_dict()

        summary = {
            "total": int(len(filtered)),
            "by_group": {
                "Slow Sellers": int(group_counts.get("Slow Sellers", 0)),
                "Medium Sellers": int(group_counts.get("Medium Sellers", 0)),
                "Fast Sellers": int(group_counts.get("Fast Sellers", 0)),
            },
            "spikes": int(dir_counts.get("spike", 0)),
            "drops": int(dir_counts.get("drop", 0)),
            "by_reason": {str(k): int(v) for k, v in reason_counts.items()},
        }

        limited = filtered.head(limit)
        anomalies_list = [
            {
                "item_id": str(row["item_id"]),
                "date": pd.to_datetime(row["date"]).strftime("%Y-%m-%d"),
                "sales": int(row["sales"]),
                "forecast": round(float(row["forecast"]), 2),
                "residual": round(float(row["residual"]), 2),
                "group": str(row["group"]),
                "threshold": round(float(row["threshold"]), 2),
                "severity": round(float(row["severity"]), 2),
                "direction": str(row["direction"]),
                "reason": str(row["reason"]),
            }
            for _, row in limited.iterrows()
        ]

        return jsonify({
            "today": today,
            "item_id": item_id if item_id else None,
            "anomalies": anomalies_list,
            "count": len(anomalies_list),
            "summary": summary,
        }), 200

    except Exception as e:
        logger.error(f"Error querying anomalies for today={today}, item={item_id}: {e}", exc_info=True)
        return jsonify({
            "error": f"Failed to query anomalies: {str(e)}"
        }), 500


@app.route("/anomaly-thresholds", methods=["GET"])
@app.route("/api/anomaly-thresholds", methods=["GET"])
def get_anomaly_thresholds():
    """
    Returns seller group anomaly thresholds from group_thresholds.csv and item counts
    from item_groups.csv, along with a concise rule description.
    """
    if not registry.is_loaded:
        return jsonify({
            "error": "Backend models and datasets are not ready yet."
        }), 503

    try:
        item_counts = registry.df_item_groups["group"].astype(str).value_counts().to_dict()
        groups_out = []
        for _, row in registry.df_group_thresholds.iterrows():
            grp_name = str(row["group"])
            groups_out.append({
                "group": grp_name,
                "normal_error_std": round(float(row["normal_error_std"]), 2),
                "effective_threshold": round(float(row["effective_threshold"]), 2),
                "item_count": int(item_counts.get(grp_name, 0)),
            })

        return jsonify({
            "rule_description": "An anomaly is a day when real sales differ from the forecast by more than the item's seller group limit (3x usual group error, minimum 3 units).",
            "groups": groups_out,
        }), 200
    except Exception as e:
        logger.error(f"Error loading anomaly thresholds: {e}", exc_info=True)
        return jsonify({
            "error": f"Failed to load anomaly thresholds: {str(e)}"
        }), 500


# =======================================================================
# 5. Real Inventory & Reorder Intelligence API (Phase 5)
# =======================================================================


def compute_item_forecast(item_id, today_dt, horizon=7):
    """
    Computes real LightGBM forecasts for a single item for a given horizon (7 or 28 days).
    Strictly protects against data leakage by slicing history <= today_dt.
    Returns DataFrame with columns ['item_id', 'date', 'forecast'].
    """
    item_hist = registry.df_history[
        (registry.df_history["item_id"] == item_id) &
        (pd.to_datetime(registry.df_history["date"]) <= today_dt)
    ].copy()

    if item_hist.empty:
        raise ValueError(f"No historical records found for item '{item_id}' on or before {today_dt.strftime('%Y-%m-%d')}.")

    future_dates = [today_dt + pd.Timedelta(days=i) for i in range(1, horizon + 1)]
    feat_df = features.build_features(
        item_hist,
        registry.df_calendar,
        registry.feature_lists,
        horizon=horizon,
        future_dates=future_dates
    )
    cols = registry.feature_lists[f"features_{horizon}"]
    model = registry.model_h7 if horizon == 7 else registry.model_h28
    raw_preds = model.predict(feat_df[cols])
    preds = np.clip(raw_preds, 0, None)

    return pd.DataFrame({
        "item_id": item_id,
        "date": feat_df["date"],
        "forecast": preds
    })


@app.route("/reorder", methods=["POST"])
@app.route("/api/reorder", methods=["POST"])
def get_reorder():
    """
    [Phase 5 Real Endpoint]
    Calculates live inventory replenishment & reorder advice for a single item.
    Enforces strict input validation, horizon-appropriate model selection (H7 for lead_time <= 7,
    H28 for lead_time > 7), error-spread variance safety buffers, and risk classification.
    """
    # 1. Readiness check
    if not registry.is_loaded:
        return jsonify({
            "status": "not_ready",
            "error": "Backend models and datasets are not yet loaded. Please check /health."
        }), 503

    # 2. JSON payload validation
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({
            "error": "Request body must be a valid JSON object."
        }), 400

    # 3. Item ID validation
    item_id = data.get("item_id")
    if not item_id or not isinstance(item_id, str) or not item_id.strip():
        return jsonify({
            "error": "Field 'item_id' is required and must be a non-empty string."
        }), 400

    item_id = item_id.strip()
    if item_id not in registry.unique_items_set:
        return jsonify({
            "error": f"Item '{item_id}' not found in Store CA_1 catalogue. Check /items for valid IDs."
        }), 400

    # 4. Date validation (YYYY-MM-DD within allowed validation range)
    today = data.get("today")
    if not today or not isinstance(today, str):
        return jsonify({
            "error": "Field 'today' is required and must be a valid date string (YYYY-MM-DD)."
        }), 400

    try:
        today_dt = pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    except Exception:
        return jsonify({
            "error": "Invalid date format for 'today'. Expected YYYY-MM-DD."
        }), 400

    if today < VALID_MIN_DATE or today > TEST_MAX_DATE:
        return jsonify({
            "error": f"Date 'today' ({today}) is outside allowed period ({VALID_MIN_DATE} to {TEST_MAX_DATE})."
        }), 400

    # 5. Current stock validation (integer >= 0)
    if "current_stock" not in data or data["current_stock"] is None:
        return jsonify({
            "error": "Field 'current_stock' is required."
        }), 400

    stock_val = data["current_stock"]
    if isinstance(stock_val, bool):
        return jsonify({
            "error": "Field 'current_stock' must be a non-negative integer (>= 0)."
        }), 400

    try:
        stock_float = float(stock_val)
        if not stock_float.is_integer() or stock_float < 0:
            return jsonify({
                "error": "Field 'current_stock' must be a non-negative integer (>= 0)."
            }), 400
        current_stock = int(stock_float)
    except (ValueError, TypeError):
        return jsonify({
            "error": "Field 'current_stock' must be a valid non-negative integer."
        }), 400

    # 6. Lead time validation (integer between 1 and 28)
    if "lead_time_days" not in data or data["lead_time_days"] is None:
        return jsonify({
            "error": "Field 'lead_time_days' is required."
        }), 400

    lt_val = data["lead_time_days"]
    if isinstance(lt_val, bool):
        return jsonify({
            "error": "Field 'lead_time_days' must be an integer between 1 and 28."
        }), 400

    try:
        lt_float = float(lt_val)
        if not lt_float.is_integer() or int(lt_float) < 1 or int(lt_float) > 28:
            return jsonify({
                "error": "Field 'lead_time_days' must be an integer between 1 and 28."
            }), 400
        lead_time_days = int(lt_float)
    except (ValueError, TypeError):
        return jsonify({
            "error": "Field 'lead_time_days' must be a valid integer between 1 and 28."
        }), 400

    # 7. Model selection and live inference (validation history or forward test window)
    try:
        if today >= TEST_MIN_DATE:
            if df_test_preds is None:
                init_test_forecast()
            if df_test_preds is None:
                return jsonify({"error": "Test forward predictions are not available."}), 503
            item_preds = test_preds_by_item.get(item_id)
            if item_preds is None or item_preds.empty:
                return jsonify({"error": f"No forward test predictions for '{item_id}'."}), 404
            horizon = 7 if lead_time_days <= 7 else 28
            end_dt = today_dt + pd.Timedelta(days=horizon)
            sliced = item_preds[
                (item_preds["date_dt"] > today_dt) & (item_preds["date_dt"] <= end_dt)
            ].copy()
            if sliced.empty:
                # If today is the final test date, use the last available forward day rate
                sliced = item_preds.tail(1).copy()
            col_name = "pred_7" if horizon == 7 else "pred_28"
            preds_df = pd.DataFrame({
                "item_id": item_id,
                "date": sliced["date_dt"],
                "forecast": sliced[col_name].values,
            })
            if horizon == 7:
                h7_preds_df = preds_df
                h28_preds_df = pd.DataFrame(columns=["item_id", "date", "forecast"])
            else:
                h7_preds_df = pd.DataFrame(columns=["item_id", "date", "forecast"])
                h28_preds_df = preds_df
        else:
            if lead_time_days <= 7:
                h7_preds_df = compute_item_forecast(item_id, today_dt, horizon=7)
                h28_preds_df = pd.DataFrame(columns=["item_id", "date", "forecast"])
            else:
                h7_preds_df = pd.DataFrame(columns=["item_id", "date", "forecast"])
                h28_preds_df = compute_item_forecast(item_id, today_dt, horizon=28)

        # 8. Compute reorder advice using validated engine
        advice = reorder.reorder_advice(
            item_id=item_id,
            current_stock=current_stock,
            lead_time_days=lead_time_days,
            h7_preds_df=h7_preds_df,
            h28_preds_df=h28_preds_df,
            error_spread_df=registry.df_item_error_spread,
            review_days=7
        )

        # 9. Format response for frontend compatibility
        advice["today"] = today
        if advice["risk"] == "High":
            advice["message"] = "Order now: stock will run out before delivery."
        elif advice["risk"] == "Medium":
            advice["message"] = "Stock is running low: plan replenishment soon."
        else:
            advice["message"] = "Stock level is adequate."

        return jsonify(advice), 200

    except ValueError as ve:
        return jsonify({"error": str(ve)}), 400
    except Exception as e:
        logger.error(f"Error computing reorder advice for {item_id} at {today}: {e}", exc_info=True)
        return jsonify({
            "error": f"Failed to compute reorder advice: {str(e)}"
        }), 500



# =======================================================================
# 6. Category / Selection Forecast API
# =======================================================================

@app.route("/forecast/category", methods=["GET"])
@app.route("/api/forecast/category", methods=["GET"])
def get_forecast_category():
    """
    Returns daily total sales and predictions of both LightGBM models (H7 and H28)
    for a chosen Category and Seller group across the last-month validation period.
    Supports filtering by category (ALL, FOODS, HOBBIES, HOUSEHOLD) and group (ALL, Slow Sellers, Medium Sellers, Fast Sellers).
    """
    if not registry.is_loaded:
        return jsonify({"error": "Backend models and datasets are not ready yet."}), 503

    if df_val_combined is None:
        init_category_forecast()
        if df_val_combined is None:
            return jsonify({"error": "Validation forecast dataset is not available."}), 503

    # Parse and validate category
    raw_category = request.args.get("category", "ALL").strip()
    category = raw_category.upper()
    valid_categories = {"ALL", "FOODS", "HOBBIES", "HOUSEHOLD"}
    if category not in valid_categories:
        return jsonify({
            "error": f"Invalid category '{raw_category}'. Allowed categories: ALL, FOODS, HOBBIES, HOUSEHOLD."
        }), 400

    # Parse and validate group
    raw_group = request.args.get("group", "ALL").strip()
    group_map = {
        "ALL": "ALL",
        "SLOW": "Slow Sellers",
        "SLOW SELLERS": "Slow Sellers",
        "SLOW_SELLERS": "Slow Sellers",
        "MEDIUM": "Medium Sellers",
        "MEDIUM SELLERS": "Medium Sellers",
        "MEDIUM_SELLERS": "Medium Sellers",
        "FAST": "Fast Sellers",
        "FAST SELLERS": "Fast Sellers",
        "FAST_SELLERS": "Fast Sellers"
    }
    normalized_group = group_map.get(raw_group.upper())
    if normalized_group is None:
        return jsonify({
            "error": f"Invalid seller group '{raw_group}'. Allowed groups: ALL, Slow Sellers, Medium Sellers, Fast Sellers (or Slow, Medium, Fast)."
        }), 400

    cache_key = (category, normalized_group)
    if cache_key in category_forecast_cache:
        return jsonify(category_forecast_cache[cache_key]), 200

    try:
        sub = df_val_combined
        if category != "ALL":
            sub = sub[sub["category"] == category]
        if normalized_group != "ALL":
            sub = sub[sub["group"] == normalized_group]

        if len(sub) == 0:
            return jsonify({
                "error": f"No items found for selection category='{category}', group='{raw_group}'."
            }), 404

        items_count = int(sub["item_id"].nunique())
        total_sales = int(sub["sales"].sum())
        total_pred_7 = float(sub["pred_7"].sum())
        total_pred_28 = float(sub["pred_28"].sum())

        # Daily aggregation
        daily = sub.groupby("date", as_index=False).agg(
            sales=("sales", "sum"),
            pred_7=("pred_7", "sum"),
            pred_28=("pred_28", "sum"),
            baseline=("lag_7", "sum")
        ).sort_values("date").reset_index(drop=True)

        avg_daily_sales = float(daily["sales"].mean())
        median_daily_sales = float(daily["sales"].median())

        # Deterministic ranking 1..28 without gaps
        daily_sorted = daily.sort_values(by=["sales", "date"], ascending=[False, True]).reset_index(drop=True)
        rank_map = {row["date"]: idx + 1 for idx, row in daily_sorted.iterrows()}
        daily["rank"] = daily["date"].map(rank_map)

        days_list = []
        for _, r in daily.iterrows():
            d_str = str(r["date"])
            s_val = int(r["sales"])
            p7_val = round(float(r["pred_7"]), 2)
            p28_val = round(float(r["pred_28"]), 2)
            base_val = round(float(r["baseline"]), 2)

            err_7 = round(p7_val - s_val, 2)
            err_28 = round(p28_val - s_val, 2)
            err_pct_7 = round((err_7 / s_val) * 100, 2) if s_val > 0 else None
            err_pct_28 = round((err_28 / s_val) * 100, 2) if s_val > 0 else None

            vs_avg_pct = round(((s_val - avg_daily_sales) / avg_daily_sales) * 100, 2) if avg_daily_sales > 0 else 0.0

            cal_row = cal_by_date.get(d_str)
            if cal_row is not None:
                wday = str(cal_row["weekday"])
                snap_bool = bool(cal_row.get("snap_CA", 0) == 1)
                ev_name = None if pd.isna(cal_row.get("event_name_1")) else str(cal_row["event_name_1"])
                ev_type = None if pd.isna(cal_row.get("event_type_1")) else str(cal_row["event_type_1"])
            else:
                wday = pd.to_datetime(d_str).strftime("%A")
                snap_bool = False
                ev_name = None
                ev_type = None

            days_list.append({
                "date": d_str,
                "weekday": wday,
                "sales": s_val,
                "pred_7": p7_val,
                "pred_28": p28_val,
                "error_7": err_7,
                "error_28": err_28,
                "error_pct_7": err_pct_7,
                "error_pct_28": err_pct_28,
                "baseline": base_val,
                "sales_7_days_earlier": base_val,
                "vs_average_pct": vs_avg_pct,
                "rank": int(r["rank"]),
                "snap": snap_bool,
                "event_name": ev_name,
                "event_type": ev_type
            })

        # 1. Daily total accuracy
        act_daily = daily["sales"].values
        p7_daily = daily["pred_7"].values
        p28_daily = daily["pred_28"].values

        daily_wape_7 = round(float(np.sum(np.abs(act_daily - p7_daily)) / np.sum(act_daily) * 100), 2) if np.sum(act_daily) > 0 else None
        daily_mae_7 = round(float(np.mean(np.abs(act_daily - p7_daily))), 2)
        daily_rmse_7 = round(float(np.sqrt(np.mean((act_daily - p7_daily) ** 2))), 2)

        daily_wape_28 = round(float(np.sum(np.abs(act_daily - p28_daily)) / np.sum(act_daily) * 100), 2) if np.sum(act_daily) > 0 else None
        daily_mae_28 = round(float(np.mean(np.abs(act_daily - p28_daily))), 2)
        daily_rmse_28 = round(float(np.sqrt(np.mean((act_daily - p28_daily) ** 2))), 2)

        # 2. Item level accuracy
        act_item = sub["sales"].values
        p7_item = sub["pred_7"].values
        p28_item = sub["pred_28"].values
        sum_act_item = np.sum(act_item)

        item_wape_7 = round(float(np.sum(np.abs(act_item - p7_item)) / sum_act_item * 100), 2) if sum_act_item > 0 else None
        item_mae_7 = round(float(np.mean(np.abs(act_item - p7_item))), 2)
        item_rmse_7 = round(float(np.sqrt(np.mean((act_item - p7_item) ** 2))), 2)

        item_wape_28 = round(float(np.sum(np.abs(act_item - p28_item)) / sum_act_item * 100), 2) if sum_act_item > 0 else None
        item_mae_28 = round(float(np.mean(np.abs(act_item - p28_item))), 2)
        item_rmse_28 = round(float(np.sqrt(np.mean((act_item - p28_item) ** 2))), 2)

        best_day_row = daily_sorted.iloc[0]
        lowest_day_row = daily_sorted.iloc[-1]

        pred_7_diff_pct = round(((total_pred_7 - total_sales) / total_sales) * 100, 1) if total_sales > 0 else 0.0
        pred_28_diff_pct = round(((total_pred_28 - total_sales) / total_sales) * 100, 1) if total_sales > 0 else 0.0

        response_data = {
            "category": category,
            "group": normalized_group,
            "items": items_count,
            "period": {
                "start": "2016-03-28",
                "end": "2016-04-24",
                "days": 28
            },
            "days": days_list,
            "metrics": {
                "daily_total": {
                    "h7": {"wape": daily_wape_7, "mae": daily_mae_7, "rmse": daily_rmse_7},
                    "h28": {"wape": daily_wape_28, "mae": daily_mae_28, "rmse": daily_rmse_28}
                },
                "item_level": {
                    "h7": {"wape": item_wape_7, "mae": item_mae_7, "rmse": item_rmse_7},
                    "h28": {"wape": item_wape_28, "mae": item_mae_28, "rmse": item_rmse_28}
                }
            },
            "summary": {
                "period": {
                    "min_date": "2016-03-28",
                    "max_date": "2016-04-24",
                    "days": 28,
                    "items": items_count
                },
                "volume": {
                    "total_sales": total_sales,
                    "avg_per_day": round(avg_daily_sales, 1),
                    "median_per_day": round(median_daily_sales, 1),
                    "best_day": {"date": str(best_day_row["date"]), "sales": int(best_day_row["sales"])},
                    "lowest_day": {"date": str(lowest_day_row["date"]), "sales": int(lowest_day_row["sales"])},
                    "avg_per_item_per_day": round(total_sales / (items_count * 28), 2)
                },
                "model_totals": {
                    "actual": total_sales,
                    "pred_7": round(total_pred_7, 1),
                    "pred_7_diff_pct": pred_7_diff_pct,
                    "pred_28": round(total_pred_28, 1),
                    "pred_28_diff_pct": pred_28_diff_pct
                }
            },
            "notes": [
                f"{val_row_diff} item-days left out (not enough history for the 28-day model)"
            ]
        }

        # Cache response
        category_forecast_cache[cache_key] = response_data
        return jsonify(response_data), 200

    except Exception as e:
        logger.error(f"Error computing category forecast: {e}", exc_info=True)
        return jsonify({"error": f"Failed to compute category forecast: {str(e)}"}), 500


@app.route("/forecast/test", methods=["GET"])
@app.route("/api/forecast/test", methods=["GET"])
def get_forecast_test():
    """
    Returns forward-only H7 and H28 predictions starting at today + 1
    for a chosen Category and Seller group on the test window (2016-04-25 to 2016-05-22).
    Never uses test actual sales or returns accuracy/error metrics.
    """
    if not registry.is_loaded:
        return jsonify({"error": "Backend models and datasets are not ready yet."}), 503

    if df_test_preds is None:
        init_test_forecast()
        if df_test_preds is None:
            return jsonify({"error": "Test dataset CA_1_test_basic.parquet is not available."}), 503

    raw_category = request.args.get("category", "ALL").strip()
    category = raw_category.upper()
    if category not in {"ALL", "FOODS", "HOBBIES", "HOUSEHOLD"}:
        return jsonify({
            "error": f"Invalid category '{raw_category}'. Allowed categories: ALL, FOODS, HOBBIES, HOUSEHOLD."
        }), 400

    raw_group = request.args.get("group", "ALL").strip()
    today = request.args.get("today", TEST_MIN_DATE).strip()
    try:
        pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    except Exception:
        return jsonify({"error": "Invalid date format for 'today'. Expected YYYY-MM-DD."}), 400

    if today < VALID_MAX_DATE or today >= TEST_MAX_DATE:
        return jsonify({
            "error": f"Date 'today' ({today}) must be between {TEST_MIN_DATE} and 2016-05-21 for forward forecasts."
        }), 400

    cache_key = (category, raw_group.upper(), today)
    if cache_key in test_forecast_cache:
        return jsonify(test_forecast_cache[cache_key]), 200

    try:
        payload = test_pipeline.aggregate_forward_test_forecast(
            df_test_preds,
            history_df=registry.df_history,
            item_groups_df=registry.df_item_groups,
            category=category,
            group=raw_group,
            today=today,
        )
        test_forecast_cache[cache_key] = payload
        return jsonify(payload), 200
    except ValueError as ve:
        return jsonify({"error": str(ve)}), 400
    except LookupError as le:
        return jsonify({"error": str(le)}), 404
    except Exception as e:
        logger.error(f"Error computing test forecast: {e}", exc_info=True)
        return jsonify({"error": f"Failed to compute test forecast: {str(e)}"}), 500


@app.route("/anomalies/live", methods=["GET"])
@app.route("/api/anomalies/live", methods=["GET"])
def get_live_alerts():
    """
    Returns forward risk/condition alerts (Price change, Event, SNAP day, Demand shift)
    for dates > today in the test window without using test actual sales or test residuals.
    """
    if not registry.is_loaded:
        return jsonify({"error": "Backend models and datasets are not ready yet."}), 503

    if df_test_preds is None:
        init_test_forecast()
        if df_test_preds is None:
            return jsonify({"error": "Test dataset CA_1_test_basic.parquet is not available."}), 503

    today = request.args.get("today", TEST_MIN_DATE).strip()
    try:
        pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    except Exception:
        return jsonify({"error": "Invalid date format for 'today'. Expected YYYY-MM-DD."}), 400

    if today < VALID_MAX_DATE or today >= TEST_MAX_DATE:
        return jsonify({
            "error": f"Date 'today' ({today}) must be between {TEST_MIN_DATE} and 2016-05-21 for live alerts."
        }), 400

    try:
        payload = test_pipeline.build_forward_risk_alerts(df_test_preds, today=today)
        return jsonify(payload), 200
    except Exception as e:
        logger.error(f"Error computing live alerts: {e}", exc_info=True)
        return jsonify({"error": f"Failed to compute live alerts: {str(e)}"}), 500


if __name__ == "__main__":
    import os
    debug_mode = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(host="0.0.0.0", port=5000, debug=debug_mode)
