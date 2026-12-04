import React, { useState, useEffect, useMemo } from 'react';
import {
  PackageCheck,
  RefreshCw,
  AlertCircle,
  Search,
  ShieldAlert,
  ShieldCheck,
  Clock,
} from 'lucide-react';
import { getReorderAdvice } from '../api.js';
import {
  CATEGORIES,
  SELLER_PILLS,
  VALID_MIN_DATE,
  TEST_END_DATE,
  clampDate,
  formatDateDisplay,
} from '../utils/formatters.js';

export function ReorderPage({ today, onChangeToday, items }) {
  const [category, setCategory] = useState('ALL');
  const [sellerType, setSellerType] = useState('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('FOODS_1_001');

  const [currentStock, setCurrentStock] = useState('12');
  const [leadTimeDays, setLeadTimeDays] = useState('7');

  const [validationError, setValidationError] = useState(null);
  const [apiError, setApiError] = useState(null);
  const [loading, setLoading] = useState(false);
  const [advice, setAdvice] = useState(null);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const targetGroup =
      SELLER_PILLS.find((p) => p.id === sellerType)?.apiGroup || 'ALL';
    return (items || []).filter((item) => {
      if (category !== 'ALL' && !item.item_id.startsWith(category)) return false;
      if (targetGroup !== 'ALL' && item.group !== targetGroup) return false;
      if (q && !item.item_id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [items, category, sellerType, searchQuery]);

  useEffect(() => {
    if (filteredItems.length > 0 && !filteredItems.some((i) => i.item_id === selectedItemId)) {
      setSelectedItemId(filteredItems[0].item_id);
    }
  }, [filteredItems, selectedItemId]);

  function validateInputs() {
    if (!selectedItemId) return 'Please select an item.';

    const stockNum = Number(currentStock);
    if (
      currentStock === '' ||
      Number.isNaN(stockNum) ||
      !Number.isInteger(stockNum) ||
      stockNum < 0
    ) {
      return 'Current stock must be a whole number >= 0.';
    }

    const ltNum = Number(leadTimeDays);
    if (
      leadTimeDays === '' ||
      Number.isNaN(ltNum) ||
      !Number.isInteger(ltNum) ||
      ltNum < 1 ||
      ltNum > 28
    ) {
      return 'Lead time days must be a whole number between 1 and 28.';
    }

    return null;
  }

  const safeToday = clampDate(today, VALID_MIN_DATE, TEST_END_DATE) || '2016-04-25';

  async function calculatePlan() {
    const errMsg = validateInputs();
    if (errMsg) {
      setValidationError(errMsg);
      return;
    }
    setValidationError(null);
    setApiError(null);
    setLoading(true);
    try {
      const res = await getReorderAdvice({
        item_id: selectedItemId,
        today: safeToday,
        current_stock: parseInt(currentStock, 10),
        lead_time_days: parseInt(leadTimeDays, 10),
      });
      setAdvice(res);
    } catch (err) {
      setApiError(err.message || 'Failed to compute reorder plan.');
    } finally {
      setLoading(false);
    }
  }

  // Automatically recalculate whenever item, date, stock, or lead time changes
  useEffect(() => {
    if (!selectedItemId || !safeToday) return;
    const timer = setTimeout(() => {
      calculatePlan();
    }, 150);
    return () => clearTimeout(timer);
  }, [selectedItemId, safeToday, currentStock, leadTimeDays]);

  const riskBadgeStyle = (risk) => {
    if (risk === 'High') {
      return {
        bg: 'bg-red-50 border-red-200 text-red-700',
        icon: <ShieldAlert className="w-4 h-4 text-red-600" />,
      };
    }
    if (risk === 'Medium') {
      return {
        bg: 'bg-amber-50 border-amber-200 text-amber-700',
        icon: <Clock className="w-4 h-4 text-amber-600" />,
      };
    }
    return {
      bg: 'bg-emerald-50 border-emerald-200 text-emerald-700',
      icon: <ShieldCheck className="w-4 h-4 text-emerald-600" />,
    };
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <PackageCheck className="w-5 h-5 text-blue-600" />
            Inventory Reorder Planner
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Live replenishment advice starting from{' '}
            <strong>{formatDateDisplay(today)} + 1</strong> (Store 01 · California)
          </p>
        </div>

        <div className="flex items-center gap-1.5 text-xs bg-white border border-slate-300 rounded px-2.5 py-1 self-start sm:self-auto">
          <label htmlFor="reorder-today" className="font-semibold text-slate-600">
            Today:
          </label>
          <input
            id="reorder-today"
            type="date"
            value={safeToday}
            min={VALID_MIN_DATE}
            max={TEST_END_DATE}
            onChange={(e) => {
              const clamped = clampDate(e.target.value, VALID_MIN_DATE, TEST_END_DATE);
              if (clamped && onChangeToday) onChangeToday(clamped);
            }}
            onBlur={(e) => {
              const clamped = clampDate(e.target.value, VALID_MIN_DATE, TEST_END_DATE) || '2016-04-25';
              if (onChangeToday) onChangeToday(clamped);
            }}
            className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
          />
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Left: Input Controls */}
        <div className="lg:col-span-5 bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm flex flex-col justify-between gap-4 text-xs h-full">
          <div className="space-y-4">
          <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-2">
            Replenishment Parameters
          </h2>

          {/* Category & Seller Group quick filter */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Seller Group</label>
              <select
                value={sellerType}
                onChange={(e) => setSellerType(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
              >
                {SELLER_PILLS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Item Search + Dropdown */}
          <div className="space-y-2">
            <label className="block font-semibold text-slate-600">Item</label>
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item_id..."
                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
            <select
              value={selectedItemId}
              onChange={(e) => setSelectedItemId(e.target.value)}
              className="w-full border border-slate-300 rounded px-2.5 py-1.5 bg-white font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              {filteredItems.length === 0 ? (
                <option value="">No items match filter</option>
              ) : (
                filteredItems.slice(0, 150).map((item) => (
                  <option key={item.item_id} value={item.item_id}>
                    {item.item_id} ({item.group})
                  </option>
                ))
              )}
            </select>
          </div>

          {/* Current Stock & Lead Time */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="current-stock-input"
                className="block font-semibold text-slate-600 mb-1"
              >
                Current Stock (units ≥ 0)
              </label>
              <input
                id="current-stock-input"
                type="number"
                min={0}
                step={1}
                value={currentStock}
                onChange={(e) => setCurrentStock(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>

            <div>
              <label
                htmlFor="lead-time-input"
                className="block font-semibold text-slate-600 mb-1"
              >
                Lead Time (1–28 days)
              </label>
              <input
                id="lead-time-input"
                type="number"
                min={1}
                max={28}
                step={1}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(e.target.value)}
                className="w-full border border-slate-300 rounded px-2.5 py-1.5 font-semibold text-slate-900 focus:outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/80 rounded-lg p-3">
              Model selection: Lead time ≤ 7 days uses <strong>H7</strong>; lead time &gt; 7 days
              uses <strong>H28</strong>.
            </div>

            {validationError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 text-red-700 font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{validationError}</span>
              </div>
            )}

            {apiError && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 text-red-700 font-medium flex items-center gap-2">
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
                <span>{apiError}</span>
              </div>
            )}
          </div>
          </div>
        </div>

        {/* Right: Advice Output */}
        <div className="lg:col-span-7 flex flex-col">
          {loading && !advice && (
            <div className="bg-white border border-slate-200/80 rounded-xl p-12 text-center text-slate-600 h-full flex flex-col items-center justify-center">
              <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
              <p className="text-sm font-medium">Calculating reorder plan...</p>
            </div>
          )}

          {advice && (
            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-5 tabular-nums h-full flex flex-col justify-between">
              {/* Top Header + Risk Badge */}
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                    {advice.group} · Model {advice.forecast_model_used}
                  </span>
                  <h2 className="text-lg font-bold text-slate-900 font-mono">{advice.item_id}</h2>
                  <p className="text-xs text-slate-600 mt-0.5">{advice.message}</p>
                </div>

                {(() => {
                  const style = riskBadgeStyle(advice.risk);
                  return (
                    <div
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded border text-xs font-bold self-start ${style.bg}`}
                    >
                      {style.icon}
                      <span>{advice.risk} Risk</span>
                    </div>
                  );
                })()}
              </div>

              {/* Primary KPIs */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-blue-50/70 border border-blue-200 rounded p-3.5">
                  <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block">
                    Order Quantity
                  </span>
                  <div className="text-2xl font-black text-blue-900 mt-1">
                    {advice.order_quantity?.toLocaleString()}
                  </div>
                  <span className="text-[11px] text-blue-700">units recommended</span>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Reorder Point
                  </span>
                  <div className="text-2xl font-bold text-slate-900 mt-1">
                    {advice.reorder_point?.toLocaleString()}
                  </div>
                  <span className="text-[11px] text-slate-500">units trigger level</span>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded p-3.5">
                  <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                    Days of Stock Left
                  </span>
                  <div className="text-2xl font-bold text-slate-900 mt-1">
                    {advice.days_of_stock_left}
                  </div>
                  <span className="text-[11px] text-slate-500">
                    vs {advice.lead_time_days}d lead time
                  </span>
                </div>
              </div>

              {/* Detailed Breakdown */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
                <div className="flex justify-between p-2.5 bg-slate-50 rounded border border-slate-200/70">
                  <span className="text-slate-500">Forecast Model Used:</span>
                  <span className="font-bold text-slate-900">{advice.forecast_model_used}</span>
                </div>
                <div className="flex justify-between p-2.5 bg-slate-50 rounded border border-slate-200/70">
                  <span className="text-slate-500">Expected Demand (Lead Time):</span>
                  <span className="font-bold text-slate-900">
                    {advice.expected_demand_in_lead_time} units
                  </span>
                </div>
                <div className="flex justify-between p-2.5 bg-slate-50 rounded border border-slate-200/70">
                  <span className="text-slate-500">Safety Stock (1.65 × σ × √LT):</span>
                  <span className="font-bold text-slate-900">{advice.safety_stock} units</span>
                </div>
                <div className="flex justify-between p-2.5 bg-slate-50 rounded border border-slate-200/70">
                  <span className="text-slate-500">Avg Daily Forecast:</span>
                  <span className="font-bold text-slate-900">
                    {advice.average_daily_forecast} units/day
                  </span>
                </div>
                <div className="flex justify-between p-2.5 bg-slate-50 rounded border border-slate-200/70">
                  <span className="text-slate-500">Typical Daily Error:</span>
                  <span className="font-bold text-slate-900">
                    ±{advice.typical_daily_error} units
                  </span>
                </div>
                <div className="flex justify-between p-2.5 bg-slate-50 rounded border border-slate-200/70">
                  <span className="text-slate-500">Current Stock:</span>
                  <span className="font-bold text-slate-900">{advice.current_stock} units</span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
