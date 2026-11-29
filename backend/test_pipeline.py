"""
DemandLens — Forward Test-Data Feature Engineering & Prediction Pipeline
Treats the test window (2016-04-25 to 2016-05-22) strictly as live/current forward data:
- Never reads or evaluates against test window actual `sales`.
- Uses prior known history (<= 2016-04-24) for lags/rolling means and carries forward
  sell_price and calendar context (SNAP, events, weekday) from CA_1_test_basic.parquet.
"""

import numpy as np
import pandas as pd

TEST_MIN_DATE = "2016-04-25"
TEST_MAX_DATE = "2016-05-22"

STORE_CLOSED_DATES = pd.to_datetime([
    "2011-12-25",
    "2012-12-25",
    "2013-12-25",
    "2014-12-25",
    "2015-12-25",
])

EVENT_TYPES = ["Cultural", "National", "Religious", "Sporting", "None"]
DEPARTMENTS = [
    "FOODS_1", "FOODS_2", "FOODS_3",
    "HOBBIES_1", "HOBBIES_2",
    "HOUSEHOLD_1", "HOUSEHOLD_2",
]

GROUP_MAP = {
    "ALL": "ALL",
    "SLOW": "Slow Sellers",
    "SLOW SELLERS": "Slow Sellers",
    "SLOW_SELLERS": "Slow Sellers",
    "MEDIUM": "Medium Sellers",
    "MEDIUM SELLERS": "Medium Sellers",
    "MEDIUM_SELLERS": "Medium Sellers",
    "FAST": "Fast Sellers",
    "FAST SELLERS": "Fast Sellers",
    "FAST_SELLERS": "Fast Sellers",
}


def build_forward_test_features(test_df, history_df, feature_lists):
    """
    Prepends historical sales strictly before the test window (< 2016-04-25),
    explicitly blanks out test-window `sales` as NaN so test actuals are never used,
    handles store closed days via sales_clean = np.nan, and computes all features
    expected by H7 and H28 LightGBM models.
    """
    # Drop/ignore test actuals completely so test sales are never read
    tdf = test_df.drop(columns=["sales"], errors="ignore").copy()
    tdf["item_id"] = tdf["item_id"].astype(str)
    tdf["dept_id"] = tdf["dept_id"].astype(str)
    tdf["date"] = pd.to_datetime(tdf["date"])
    tdf["sales"] = np.nan
    tdf["event_name_1"] = tdf["event_name_1"].astype(object)
    tdf["event_type_1"] = tdf["event_type_1"].astype(object)
    tdf["_is_test"] = True

    test_min_date = tdf["date"].min()

    if history_df is not None and len(history_df) > 0:
        hdf = history_df[["item_id", "dept_id", "date", "sales", "sell_price"]].copy()
        hdf["item_id"] = hdf["item_id"].astype(str)
        hdf["dept_id"] = hdf["dept_id"].astype(str)
        hdf["date"] = pd.to_datetime(hdf["date"])
        hdf = hdf[hdf["date"] < test_min_date].copy()
        hdf["_is_test"] = False
        combined = pd.concat([hdf, tdf], ignore_index=True, sort=False)
    else:
        combined = tdf

    combined = combined.sort_values(["item_id", "date"]).reset_index(drop=True)

    # Mask store closed days when computing lags/rolling means
    combined["sales_clean"] = combined["sales"].astype(float)
    combined.loc[combined["date"].isin(STORE_CLOSED_DATES), "sales_clean"] = np.nan

    # Carry forward sell_price chronologically per item
    combined["sell_price"] = (
        combined.groupby("item_id", sort=False)["sell_price"]
        .transform(lambda s: s.ffill().bfill())
        .fillna(0.0)
        .astype(float)
    )

    grouped_clean = combined.groupby("item_id", sort=False)["sales_clean"]

    # Lags & rolling means using ONLY prior known history; forward-fill last known
    # lag_7 / rolling_mean_7 across the unknown future test horizon
    combined["lag_7"] = (
        grouped_clean.shift(7)
        .groupby(combined["item_id"], sort=False)
        .ffill()
    )
    combined["rolling_mean_7"] = (
        grouped_clean.transform(lambda s: s.shift(7).rolling(7, min_periods=1).mean())
        .groupby(combined["item_id"], sort=False)
        .ffill()
    )
    combined["lag_28"] = (
        grouped_clean.shift(28)
        .groupby(combined["item_id"], sort=False)
        .ffill()
    )
    combined["rolling_mean_28"] = (
        grouped_clean.transform(lambda s: s.shift(28).rolling(28, min_periods=1).mean())
        .groupby(combined["item_id"], sort=False)
        .ffill()
    )

    # 7-day price difference using known forward sell_price
    combined["price_change"] = (
        combined.groupby("item_id", sort=False)["sell_price"]
        .transform(lambda s: s - s.shift(7))
        .fillna(0.0)
    )

    out = combined[combined["_is_test"] == True].copy().reset_index(drop=True)

    # Calendar / weekend / event / cyclical features
    out["wday"] = out["wday"].fillna(1).astype(int)
    out["month"] = out["month"].fillna(out["date"].dt.month).astype(int)
    out["year"] = out["year"].fillna(out["date"].dt.year).astype(int)
    out["snap"] = out["snap"].fillna(0).astype(int)
    out["is_weekend"] = out["wday"].isin([1, 2]).astype(int)

    has_ev_name = out["event_name_1"].notna() & (out["event_name_1"].astype(str) != "nan")
    has_ev_type = out["event_type_1"].notna() & (out["event_type_1"].astype(str) != "nan")
    out["has_event"] = (has_ev_name | has_ev_type).astype(int)

    event_clean = out["event_type_1"].where(has_ev_type, "None").astype(str)
    for ev in EVENT_TYPES:
        out[f"ev_{ev}"] = (event_clean == ev).astype(int)

    for dept in DEPARTMENTS:
        out[f"dept_{dept}"] = (out["dept_id"] == dept).astype(int)

    out["wday_sin"] = np.sin(2 * np.pi * out["wday"] / 7.0)
    out["wday_cos"] = np.cos(2 * np.pi * out["wday"] / 7.0)
    out["month_sin"] = np.sin(2 * np.pi * out["month"] / 12.0)
    out["month_cos"] = np.cos(2 * np.pi * out["month"] / 12.0)

    numeric_cols = [
        c for c in set(feature_lists["features_7"] + feature_lists["features_28"])
        if c != "item_id"
    ]
    out[numeric_cols] = (
        out[numeric_cols]
        .replace([np.inf, -np.inf], np.nan)
        .fillna(0.0)
    )

    out["item_id_str"] = out["item_id"].astype(str)
    out["item_id"] = pd.Categorical(
        out["item_id_str"],
        categories=feature_lists["item_categories"],
    )
    out["date_str"] = out["date"].dt.strftime("%Y-%m-%d")
    return out


def predict_forward_test_data(test_df, history_df, model_h7, model_h28, feature_lists, item_groups_df=None):
    """
    Generates forward-only H7 and H28 LightGBM predictions (>= 0) for the test window
    without using test actual sales.
    """
    feat_df = build_forward_test_features(test_df, history_df, feature_lists)

    cols_7 = feature_lists["features_7"]
    cols_28 = feature_lists["features_28"]

    pred_7 = np.clip(model_h7.predict(feat_df[cols_7]), 0.0, None)
    pred_28 = np.clip(model_h28.predict(feat_df[cols_28]), 0.0, None)

    result = pd.DataFrame({
        "item_id": feat_df["item_id_str"],
        "date": feat_df["date_str"],
        "date_dt": pd.to_datetime(feat_df["date_str"]),
        "sell_price": feat_df["sell_price"].astype(float),
        "price_change": np.round(feat_df["price_change"].astype(float), 2),
        "rolling_mean_28": np.round(feat_df["rolling_mean_28"].astype(float), 2),
        "pred_7": np.round(pred_7.astype(float), 4),
        "pred_28": np.round(pred_28.astype(float), 4),
        "snap": feat_df["snap"].astype(int),
        "event_name_1": feat_df["event_name_1"],
        "event_type_1": feat_df["event_type_1"],
        "category": feat_df["item_id_str"].apply(lambda x: x.split("_")[0]),
    })

    if item_groups_df is not None and len(item_groups_df) > 0:
        groups_clean = item_groups_df[["item_id", "group"]].drop_duplicates("item_id")
        result = result.merge(groups_clean, on="item_id", how="left")
        result["group"] = result["group"].fillna("Slow Sellers")
    else:
        result["group"] = "Slow Sellers"

    return result


def build_recent_history_series(history_df, category="ALL", group="ALL", item_groups_df=None, days_back=14):
    """
    Returns recent known historical daily totals (<= 2016-04-24) for context alongside
    live forward forecasts.
    """
    if history_df is None or len(history_df) == 0:
        return []

    hdf = history_df.copy()
    hdf["item_id"] = hdf["item_id"].astype(str)
    hdf["category"] = hdf["item_id"].apply(lambda x: x.split("_")[0])
    hdf["date_dt"] = pd.to_datetime(hdf["date"])

    max_hist_date = hdf["date_dt"].max()
    cutoff = max_hist_date - pd.Timedelta(days=days_back - 1)
    hdf = hdf[hdf["date_dt"] >= cutoff].copy()

    cat = (category or "ALL").strip().upper()
    norm_group = GROUP_MAP.get((group or "ALL").strip().upper(), "ALL")

    if cat != "ALL":
        hdf = hdf[hdf["category"] == cat]
    if norm_group != "ALL" and item_groups_df is not None:
        valid_ids = set(
            item_groups_df[item_groups_df["group"] == norm_group]["item_id"].astype(str)
        )
        hdf = hdf[hdf["item_id"].isin(valid_ids)]

    if len(hdf) == 0:
        return []

    hdf["rev_sales"] = hdf["sales"].astype(float) * hdf["sell_price"].fillna(0.0).astype(float)
    hdf["date_str"] = hdf["date_dt"].dt.strftime("%Y-%m-%d")

    daily = (
        hdf.groupby("date_str", as_index=False)
        .agg(sales=("sales", "sum"), rev_sales=("rev_sales", "sum"))
        .sort_values("date_str")
    )

    return [
        {
            "date": str(r["date_str"]),
            "weekday": pd.to_datetime(r["date_str"]).strftime("%A"),
            "sales": int(r["sales"]),
            "revenue_sales": round(float(r["rev_sales"]), 2),
        }
        for _, r in daily.iterrows()
    ]


def aggregate_forward_test_forecast(
    pred_df,
    history_df=None,
    item_groups_df=None,
    category="ALL",
    group="ALL",
    today=TEST_MIN_DATE,
):
    """
    Aggregates forward-only predictions starting at `today + 1` (up to min(today + 28, 2016-05-22))
    for a given Category and Seller group. Returns NO test actuals and NO evaluation metrics.
    """
    cat = (category or "ALL").strip().upper()
    norm_group = GROUP_MAP.get((group or "ALL").strip().upper())
    if norm_group is None:
        raise ValueError(
            f"Invalid seller group '{group}'. Allowed: ALL, Slow, Medium, Fast."
        )

    today_dt = pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    h7_end_dt = today_dt + pd.Timedelta(days=7)
    h28_end_dt = today_dt + pd.Timedelta(days=28)

    sub = pred_df[
        (pred_df["date_dt"] > today_dt) & (pred_df["date_dt"] <= h28_end_dt)
    ]
    if cat != "ALL":
        sub = sub[sub["category"] == cat]
    if norm_group != "ALL":
        sub = sub[sub["group"] == norm_group]

    if len(sub) == 0:
        raise LookupError(
            f"No forward forecast days available after {today} for category='{cat}', group='{group}'."
        )

    sub = sub.copy()
    sub["rev_pred_7"] = sub["pred_7"] * sub["sell_price"]
    sub["rev_pred_28"] = sub["pred_28"] * sub["sell_price"]

    daily = (
        sub.groupby("date", as_index=False)
        .agg(
            date_dt=("date_dt", "first"),
            pred_7=("pred_7", "sum"),
            pred_28=("pred_28", "sum"),
            rev_pred_7=("rev_pred_7", "sum"),
            rev_pred_28=("rev_pred_28", "sum"),
            snap=("snap", "max"),
            event_name_1=("event_name_1", "first"),
            event_type_1=("event_type_1", "first"),
        )
        .sort_values("date")
        .reset_index(drop=True)
    )

    items_count = int(sub["item_id"].nunique())
    days_list = []
    h7_total_units = 0.0
    h7_total_rev = 0.0
    h7_days_count = 0

    for _, r in daily.iterrows():
        d_str = str(r["date"])
        in_h7 = r["date_dt"] <= h7_end_dt
        p7_val = round(float(r["pred_7"]), 2) if in_h7 else None
        rp7_val = round(float(r["rev_pred_7"]), 2) if in_h7 else None
        if in_h7:
            h7_total_units += p7_val
            h7_total_rev += rp7_val
            h7_days_count += 1

        p28_val = round(float(r["pred_28"]), 2)
        rp28_val = round(float(r["rev_pred_28"]), 2)
        ev_name = None if pd.isna(r["event_name_1"]) else str(r["event_name_1"])
        ev_type = None if pd.isna(r["event_type_1"]) else str(r["event_type_1"])

        days_list.append({
            "date": d_str,
            "weekday": pd.to_datetime(d_str).strftime("%A"),
            "pred_7": p7_val,
            "pred_28": p28_val,
            "revenue_pred_7": rp7_val,
            "revenue_pred_28": rp28_val,
            "snap": bool(r["snap"] == 1),
            "event_name": ev_name,
            "event_type": ev_type,
        })

    total_pred_28 = float(daily["pred_28"].sum())
    total_rev_28 = float(daily["rev_pred_28"].sum())
    avg_sell_price = round(float(sub["sell_price"].mean()), 2) if len(sub) > 0 else 4.49

    history_series = build_recent_history_series(
        history_df, category=cat, group=norm_group, item_groups_df=item_groups_df, days_back=14
    )

    return {
        "source": "test",
        "mode": "forward_only",
        "today": today,
        "category": cat,
        "group": norm_group,
        "items": items_count,
        "avg_sell_price": avg_sell_price,
        "period": {
            "start": str(daily["date"].min()),
            "end": str(daily["date"].max()),
            "days": int(len(daily)),
            "h7_days": h7_days_count,
        },
        "history": history_series,
        "days": days_list,
        "summary": {
            "period": {
                "min_date": str(daily["date"].min()),
                "max_date": str(daily["date"].max()),
                "days": int(len(daily)),
                "items": items_count,
            },
            "model_totals": {
                "pred_7": round(h7_total_units, 1),
                "revenue_pred_7": round(h7_total_rev, 2),
                "h7_days": h7_days_count,
                "pred_28": round(total_pred_28, 1),
                "revenue_pred_28": round(total_rev_28, 2),
                "avg_daily_pred_28": round(total_pred_28 / len(daily), 1),
                "avg_daily_rev_28": round(total_rev_28 / len(daily), 2),
            },
        },
    }


def build_forward_risk_alerts(pred_df, today=TEST_MIN_DATE, limit=500):
    """
    Builds live forward risk/condition alerts for dates > today (2016-04-25..2016-05-22)
    without reading test actual sales or computing test residuals.
    Alert types: Price change, Event, SNAP day, Demand shift (pred_28 vs rolling_mean_28).
    """
    today_dt = pd.to_datetime(today, format="%Y-%m-%d", errors="raise")
    horizon_end = today_dt + pd.Timedelta(days=7)

    sub = pred_df[
        (pred_df["date_dt"] > today_dt) & (pred_df["date_dt"] <= horizon_end)
    ].copy()

    if len(sub) == 0:
        return {"today": today, "alerts": [], "count": 0, "summary": {"total": 0}}

    has_price_chg = sub["price_change"].abs() >= 0.05
    has_event = sub["event_name_1"].notna() & (sub["event_name_1"].astype(str) != "nan")
    has_snap = sub["snap"] == 1
    # Forward demand shift vs 28-day historical baseline
    base = sub["rolling_mean_28"].clip(lower=0.5)
    rel_shift = (sub["pred_28"] - sub["rolling_mean_28"]) / base
    has_shift = rel_shift.abs() >= 0.75

    flagged = sub[has_price_chg | has_event | has_snap | has_shift].copy()
    if len(flagged) == 0:
        return {"today": today, "alerts": [], "count": 0, "summary": {"total": 0}}

    alerts = []
    counts = {"price_change": 0, "event": 0, "snap_day": 0, "demand_shift": 0}

    # Prioritize price_change and demand_shift first
    flagged["_prio"] = 3
    flagged.loc[flagged["snap"] == 1, "_prio"] = 2
    flagged.loc[flagged["event_name_1"].notna(), "_prio"] = 1
    flagged.loc[flagged["price_change"].abs() >= 0.05, "_prio"] = 0
    flagged = flagged.sort_values(["_prio", "date", "item_id"])

    for _, r in flagged.head(limit).iterrows():
        ev_name = None if pd.isna(r["event_name_1"]) else str(r["event_name_1"])
        if abs(float(r["price_change"])) >= 0.05:
            alert_type = "Price change"
            detail = f"Price {'+' if r['price_change'] > 0 else ''}{r['price_change']:.2f}"
            counts["price_change"] += 1
        elif ev_name:
            alert_type = f"Event ({ev_name})"
            detail = f"Calendar event: {ev_name}"
            counts["event"] += 1
        elif int(r["snap"]) == 1:
            alert_type = "SNAP day"
            detail = "SNAP benefit day active"
            counts["snap_day"] += 1
        else:
            direction = "surge" if r["pred_28"] >= r["rolling_mean_28"] else "dip"
            alert_type = f"Forward demand {direction}"
            detail = f"H28 {r['pred_28']:.2f} vs 28d avg {r['rolling_mean_28']:.2f}"
            counts["demand_shift"] += 1

        alerts.append({
            "item_id": str(r["item_id"]),
            "date": str(r["date"]),
            "group": str(r["group"]),
            "category": str(r["category"]),
            "pred_7": round(float(r["pred_7"]), 2),
            "pred_28": round(float(r["pred_28"]), 2),
            "rolling_mean_28": round(float(r["rolling_mean_28"]), 2),
            "sell_price": round(float(r["sell_price"]), 2),
            "price_change": round(float(r["price_change"]), 2),
            "snap": bool(r["snap"] == 1),
            "event_name": ev_name,
            "alert_type": alert_type,
            "detail": detail,
        })

    return {
        "today": today,
        "mode": "forward_alerts",
        "alerts": alerts,
        "count": len(alerts),
        "total_matching": int(len(flagged)),
        "summary": {
            "total": int(len(flagged)),
            **counts,
        },
    }
