import React, { useState, useEffect, useMemo } from 'react';
import {
  TrendingUp,
  AlertCircle,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Calendar,
  Database,
  BarChart3,
} from 'lucide-react';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { getForecastCategory, getForecastTest } from '../api.js';
import {
  CATEGORIES,
  SELLER_PILLS,
  VALID_MIN_DATE,
  VALID_MAX_DATE,
  TEST_MIN_DATE,
  TEST_MAX_DATE,
  clampDate,
  getEffectivePrice,
  formatDollars,
  formatUnits,
  formatDateDisplay,
  formatShortDate,
} from '../utils/formatters.js';

function formatExactDollars(dollars) {
  if (dollars == null || Number.isNaN(Number(dollars))) return '—';
  return (
    '$' +
    Number(dollars).toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

function TwoLineMetric({
  units,
  price,
  exactDollars = null,
  valueClass = 'text-slate-900 text-sm font-bold',
  unitClass = 'text-[11px] text-slate-400 font-medium',
}) {
  const dollarStr =
    exactDollars != null ? formatExactDollars(exactDollars) : formatDollars(units, price);
  return (
    <div className="tabular-nums">
      <div className={valueClass}>{dollarStr}</div>
      <div className={unitClass}>{formatUnits(units)}</div>
    </div>
  );
}

export function ForecastExplorer({
  today,
  onChangeToday,
  valToday,
  onChangeValToday,
  selectedCategory,
  onChangeCategory,
  selectedSellerType,
  onChangeSellerType,
}) {
  const [dataSource, setDataSource] = useState('test'); // 'test' | 'validation'
  const [horizon, setHorizon] = useState('both'); // 'h7' | 'h28' | 'both'
  const [showBaseline, setShowBaseline] = useState(false);

  const [forecastData, setForecastData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedDayIndex, setSelectedDayIndex] = useState(0);

  const isTestMode = dataSource === 'test';
  const activeMinDate = isTestMode ? TEST_MIN_DATE : VALID_MIN_DATE;
  const activeMaxDate = isTestMode ? TEST_MAX_DATE : VALID_MAX_DATE;
  const activeDate =
    clampDate(isTestMode ? today : valToday, activeMinDate, activeMaxDate) ||
    activeMinDate;

  const effectivePrice =
    forecastData?.avg_sell_price || getEffectivePrice(selectedCategory, selectedSellerType);

  async function loadForecast() {
    setLoading(true);
    setError(null);
    try {
      const res = isTestMode
        ? await getForecastTest(selectedCategory, selectedSellerType, activeDate)
        : await getForecastCategory(selectedCategory, selectedSellerType);
      setForecastData(res);
      const daysList = res?.days || [];
      if (!isTestMode) {
        const todayIdx = daysList.findIndex((d) => d.date === valToday);
        setSelectedDayIndex(todayIdx >= 0 ? todayIdx : Math.max(0, daysList.length - 1));
      } else {
        setSelectedDayIndex(0);
      }
    } catch (err) {
      setError(err.message || 'Unable to load forecast data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadForecast();
  }, [dataSource, selectedCategory, selectedSellerType, isTestMode ? today : null]);

  useEffect(() => {
    if (isTestMode || !forecastData?.days?.length) return;
    const idx = forecastData.days.findIndex((d) => d.date === valToday);
    if (idx >= 0) setSelectedDayIndex(idx);
  }, [valToday, isTestMode, forecastData]);

  const days = forecastData?.days || [];
  const selectedDay = days[selectedDayIndex] || days[0] || null;

  // Build chart series: in test mode, prepend prior known history (<= 2016-04-24) before forward days
  const chartData = useMemo(() => {
    if (!isTestMode) {
      return days.map((d, index) => ({
        ...d,
        index,
        dateLabel: formatShortDate(d.date),
      }));
    }
    const histRows = (forecastData?.history || []).map((h) => ({
      date: h.date,
      weekday: h.weekday,
      dateLabel: formatShortDate(h.date),
      sales: h.sales,
      revenue_sales: h.revenue_sales,
      pred_7: null,
      pred_28: null,
      isHistory: true,
      index: -1,
    }));
    const fwdRows = days.map((d, index) => ({
      ...d,
      sales: null,
      isHistory: false,
      index,
      dateLabel: formatShortDate(d.date),
    }));
    return [...histRows, ...fwdRows];
  }, [isTestMode, forecastData, days]);

  function handleKeyDown(e) {
    if (!days.length) return;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSelectedDayIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSelectedDayIndex((prev) => Math.min(days.length - 1, prev + 1));
    }
  }

  const showH7 = horizon === 'h7' || horizon === 'both';
  const showH28 = horizon === 'h28' || horizon === 'both';

  const categoryLabel =
    CATEGORIES.find((c) => c.id === selectedCategory)?.label || selectedCategory;
  const sellerLabel =
    SELLER_PILLS.find((s) => s.id === selectedSellerType)?.apiGroup || 'All';

  const renderDot = (color, key) => (dotProps) => {
    const { cx, cy, payload } = dotProps;
    if (cx == null || cy == null || payload.isHistory) return null;
    if (payload.index === selectedDayIndex) {
      return (
        <g key={`${key}-${payload.date}`}>
          <circle cx={cx} cy={cy} r={6} fill={color} stroke="#FFFFFF" strokeWidth={2} />
          <circle cx={cx} cy={cy} r={9} fill="none" stroke={color} strokeWidth={1.5} opacity={0.55} />
        </g>
      );
    }
    return <circle key={`${key}-${payload.date}`} cx={cx} cy={cy} r={2.5} fill={color} />;
  };

  function ChartTooltip({ active, payload }) {
    if (!active || !payload || !payload.length) return null;
    const d = payload[0]?.payload;
    if (!d) return null;

    const salesDollars =
      d.revenue_sales != null ? formatExactDollars(d.revenue_sales) : formatDollars(d.sales, effectivePrice);
    const p7Dollars =
      d.revenue_pred_7 != null ? formatExactDollars(d.revenue_pred_7) : formatDollars(d.pred_7, effectivePrice);
    const p28Dollars =
      d.revenue_pred_28 != null ? formatExactDollars(d.revenue_pred_28) : formatDollars(d.pred_28, effectivePrice);
    const baseDollars =
      d.revenue_baseline != null ? formatExactDollars(d.revenue_baseline) : formatDollars(d.baseline, effectivePrice);

    return (
      <div className="bg-slate-900 text-white rounded p-3 shadow-lg text-xs space-y-1.5 border border-slate-700 min-w-[220px]">
        <div className="font-semibold text-slate-200 border-b border-slate-700 pb-1 flex justify-between gap-3">
          <span>
            {d.date} ({d.weekday})
          </span>
          {d.isHistory ? (
            <span className="text-slate-400">History</span>
          ) : d.index === selectedDayIndex ? (
            <span className="text-blue-400 font-bold">Selected</span>
          ) : null}
        </div>
        <div className="space-y-1">
          {d.sales != null && (
            <div className="flex justify-between gap-4">
              <span className="text-slate-300">Known Sales:</span>
              <span className="font-semibold">
                {salesDollars} · {formatUnits(d.sales)}
              </span>
            </div>
          )}
          {showH7 && d.pred_7 != null && (
            <div className="flex justify-between gap-4">
              <span className="text-[#2EC4B6]">7-Day (H7):</span>
              <span className="font-semibold text-[#2EC4B6]">
                {p7Dollars} · {formatUnits(d.pred_7)}
              </span>
            </div>
          )}
          {showH28 && d.pred_28 != null && (
            <div className="flex justify-between gap-4">
              <span className="text-[#F59E0B]">28-Day (H28):</span>
              <span className="font-semibold text-[#F59E0B]">
                {p28Dollars} · {formatUnits(d.pred_28)}
              </span>
            </div>
          )}
          {!isTestMode && showBaseline && d.baseline != null && (
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Baseline (Lag 7):</span>
              <span className="font-semibold text-slate-300">
                {baseDollars} · {formatUnits(d.baseline)}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header & Controls */}
      <div className="flex flex-col gap-4 pb-4 border-b border-slate-200">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
              <TrendingUp className="w-5 h-5 text-blue-600" />
              Forecast & Demand Explorer
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {isTestMode ? (
                <>
                  Live forward forecast from <strong>{formatDateDisplay(today)} + 1</strong> (Store 01 · California)
                </>
              ) : (
                <>
                  Validation comparison: <strong>28 Mar to 24 Apr 2016</strong> (Store 01 · California)
                </>
              )}
              {forecastData && (
                <span className="ml-2 text-blue-700 font-medium">
                  · {categoryLabel}, {sellerLabel === 'ALL' ? 'All Sellers' : sellerLabel},{' '}
                  {forecastData.items?.toLocaleString()} items
                </span>
              )}
            </p>
          </div>

          {/* Horizon & Mode Switchers */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
              <span className="text-[11px] font-semibold text-slate-500 px-2">Horizon:</span>
              {[
                { id: 'h7', label: 'H7 (7d)' },
                { id: 'h28', label: 'H28 (28d)' },
                { id: 'both', label: 'Both' },
              ].map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => setHorizon(h.id)}
                  className={`px-2.5 py-1 rounded transition-colors ${
                    horizon === h.id
                      ? 'bg-slate-900 text-white font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {h.label}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center bg-slate-100 p-1 rounded-lg border border-slate-200 text-xs">
              <button
                type="button"
                onClick={() => setDataSource('test')}
                className={`px-2.5 py-1 rounded transition-colors ${
                  isTestMode
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Live Forecast (Test)
              </button>
              <button
                type="button"
                onClick={() => setDataSource('validation')}
                className={`px-2.5 py-1 rounded transition-colors ${
                  !isTestMode
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Validation Accuracy
              </button>
            </div>
          </div>
        </div>

        {/* Filter Bar: Category, Seller Pills, Today Date */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <label
                htmlFor="forecast-category"
                className="text-xs font-semibold text-slate-600"
              >
                Category:
              </label>
              <select
                id="forecast-category"
                value={selectedCategory}
                onChange={(e) => onChangeCategory(e.target.value)}
                className="bg-white border border-slate-300 rounded px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:ring-1 focus:ring-blue-500 focus:outline-none cursor-pointer"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-500 px-1.5">Seller:</span>
              {SELLER_PILLS.map((pill) => {
                const active = selectedSellerType === pill.id;
                return (
                  <button
                    key={pill.id}
                    type="button"
                    onClick={() => onChangeSellerType(pill.id)}
                    className={`px-3 py-1 rounded text-xs transition-all ${
                      active
                        ? 'bg-blue-600 text-white font-semibold shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-white/80 font-medium'
                    }`}
                  >
                    {pill.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2 text-xs">
            <label htmlFor="explorer-today" className="font-semibold text-slate-600">
              Today:
            </label>
            <input
              id="explorer-today"
              type="date"
              value={activeDate}
              min={activeMinDate}
              max={activeMaxDate}
              onChange={(e) => {
                const clamped = clampDate(e.target.value, activeMinDate, activeMaxDate);
                if (!clamped) return;
                if (isTestMode) onChangeToday(clamped);
                else onChangeValToday(clamped);
              }}
              onBlur={(e) => {
                const clamped = clampDate(e.target.value, activeMinDate, activeMaxDate) || activeMinDate;
                if (isTestMode) onChangeToday(clamped);
                else onChangeValToday(clamped);
              }}
              className="bg-white border border-slate-300 rounded px-2.5 py-1 text-xs font-semibold text-slate-800 focus:ring-1 focus:ring-blue-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {loading && (
        <div className="bg-white border border-slate-200 rounded p-12 text-center text-slate-600">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
          <p className="text-sm font-medium">Loading forecast data...</p>
        </div>
      )}

      {!loading && error && (
        <div className="bg-white border border-red-200 rounded p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
          <h2 className="text-sm font-bold text-slate-900">Failed to load forecast data</h2>
          <p className="text-xs text-slate-600 max-w-md mx-auto">{error}</p>
          <button
            type="button"
            onClick={loadForecast}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {!loading && !error && forecastData && forecastData.items > 0 && (
        <>
          {/* Validation-only Item-level accuracy card (hidden in live test mode) */}
          {!isTestMode && forecastData.metrics?.item_level && (
            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-3">
              <div className="border-b border-slate-100 pb-2.5 flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-indigo-600" />
                  Item-level accuracy (Validation)
                </h2>
                <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-semibold tabular-nums">
                  {(forecastData.items * (forecastData.period?.days || 28)).toLocaleString()} item-days
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {showH7 && (
                  <div className="border-l-2 border-[#2EC4B6] pl-3">
                    <span className="text-[10px] font-bold text-[#0f6c64] uppercase tracking-wider block">
                      7-Day Model (H7)
                    </span>
                    <div className="mt-1.5 grid grid-cols-3 gap-2 text-xs tabular-nums">
                      <div>
                        <span className="text-slate-400 block text-[10px]">WAPE</span>
                        <span className="font-semibold text-slate-900">
                          {forecastData.metrics.item_level.h7?.wape != null
                            ? `${forecastData.metrics.item_level.h7.wape}%`
                            : 'n/a'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">MAE</span>
                        <span className="font-semibold text-slate-900">
                          {forecastData.metrics.item_level.h7?.mae?.toLocaleString()} units
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">RMSE</span>
                        <span className="font-semibold text-slate-900">
                          {forecastData.metrics.item_level.h7?.rmse?.toLocaleString()} units
                        </span>
                      </div>
                    </div>
                  </div>
                )}

                {showH28 && (
                  <div className="border-l-2 border-[#F59E0B] pl-3">
                    <span className="text-[10px] font-bold text-[#a06304] uppercase tracking-wider block">
                      28-Day Model (H28)
                    </span>
                    <div className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <span className="text-slate-400 block text-[10px]">WAPE</span>
                        <span className="font-semibold text-slate-900">
                          {forecastData.metrics.item_level.h28?.wape != null
                            ? `${forecastData.metrics.item_level.h28.wape}%`
                            : 'n/a'}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">MAE</span>
                        <span className="font-semibold text-slate-900">
                          {forecastData.metrics.item_level.h28?.mae?.toLocaleString()} units
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">RMSE</span>
                        <span className="font-semibold text-slate-900">
                          {forecastData.metrics.item_level.h28?.rmse?.toLocaleString()} units
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Chart + Selected Day Details Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Chart */}
            <div
              tabIndex={0}
              onKeyDown={handleKeyDown}
              className="lg:col-span-8 bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-4 focus:outline-none focus:ring-2 focus:ring-blue-500/30"
            >
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {isTestMode
                      ? 'Known History & Forward Demand Forecast'
                      : 'Daily Total Sales vs Model Forecasts'}
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Click any forecast point or use arrow keys to inspect a day.
                  </p>
                </div>

                <div className="flex items-center gap-1.5">
                  {selectedDay && (
                    <span className="hidden md:inline-flex items-center px-2.5 py-1 rounded-full bg-blue-50 text-blue-700 text-[11px] font-semibold mr-1 tabular-nums">
                      {formatShortDate(selectedDay.date)}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedDayIndex((p) => Math.max(0, p - 1))}
                    disabled={selectedDayIndex === 0}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 text-xs flex items-center gap-1 transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                    <span className="hidden sm:inline">Prev</span>
                  </button>
                  <span className="text-xs font-mono font-semibold text-slate-600 px-2 tabular-nums">
                    Day {selectedDayIndex + 1}/{days.length}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDayIndex((p) => Math.min(days.length - 1, p + 1))
                    }
                    disabled={selectedDayIndex === days.length - 1}
                    className="p-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 text-xs flex items-center gap-1 transition-colors"
                  >
                    <span className="hidden sm:inline">Next</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Legend & Validation Baseline */}
              <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#0F1B2D]" />
                    {isTestMode ? 'Known history (≤ 24 Apr)' : 'Actual sales'}
                  </span>
                  {showH7 && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#0f6c64]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#2EC4B6]" />
                      7-day model (H7)
                    </span>
                  )}
                  {showH28 && (
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#a06304]">
                      <span className="w-2.5 h-2.5 rounded-full bg-[#F59E0B]" />
                      28-day model (H28)
                    </span>
                  )}
                </div>

                {!isTestMode && (
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-600">
                    <input
                      type="checkbox"
                      checked={showBaseline}
                      onChange={(e) => setShowBaseline(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Baseline (same day last week)</span>
                  </label>
                )}
              </div>

              <div className="h-[360px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart
                    data={chartData}
                    onClick={(e) => {
                      const idx = e?.activePayload?.[0]?.payload?.index;
                      if (idx != null && idx >= 0) {
                        setSelectedDayIndex(idx);
                      }
                    }}
                    margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                    <XAxis
                      dataKey="dateLabel"
                      tick={{ fill: '#64748B', fontSize: 11 }}
                      tickLine={false}
                      axisLine={{ stroke: '#CBD5E1' }}
                    />
                    <YAxis
                      tick={{ fill: '#64748B', fontSize: 11 }}
                      tickLine={false}
                      axisLine={{ stroke: '#CBD5E1' }}
                    />
                    <Tooltip content={<ChartTooltip />} />
                    {selectedDay && (
                      <ReferenceLine
                        x={formatShortDate(selectedDay.date)}
                        stroke="#3B82F6"
                        strokeWidth={2}
                        strokeDasharray="3 3"
                      />
                    )}
                    <Line
                      type="linear"
                      dataKey="sales"
                      stroke="#0F1B2D"
                      strokeWidth={2.5}
                      dot={isTestMode ? { r: 2.5, fill: '#0F1B2D' } : renderDot('#0F1B2D', 'sales')}
                      activeDot={{ r: 6.5, stroke: '#FFFFFF', strokeWidth: 2 }}
                      connectNulls={false}
                      isAnimationActive={false}
                    />
                    {showH7 && (
                      <Line
                        type="linear"
                        dataKey="pred_7"
                        stroke="#2EC4B6"
                        strokeWidth={2}
                        dot={renderDot('#2EC4B6', 'pred_7')}
                        activeDot={{ r: 6.5, stroke: '#FFFFFF', strokeWidth: 2 }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    )}
                    {showH28 && (
                      <Line
                        type="linear"
                        dataKey="pred_28"
                        stroke="#F59E0B"
                        strokeWidth={2}
                        dot={renderDot('#F59E0B', 'pred_28')}
                        activeDot={{ r: 6.5, stroke: '#FFFFFF', strokeWidth: 2 }}
                        connectNulls={false}
                        isAnimationActive={false}
                      />
                    )}
                    {!isTestMode && showBaseline && (
                      <Line
                        type="linear"
                        dataKey="baseline"
                        stroke="#64748B"
                        strokeWidth={1.5}
                        strokeDasharray="4 4"
                        dot={false}
                        isAnimationActive={false}
                      />
                    )}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Selected Day Details Panel */}
            <div className="lg:col-span-4 bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                    Selected Day Details
                  </h3>
                  <span className="text-[10px] px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">
                    Day {selectedDayIndex + 1} of {days.length}
                  </span>
                </div>
                {selectedDay && (
                  <div className="mt-1">
                    <span className="text-base font-bold text-slate-900 block">
                      {formatDateDisplay(selectedDay.date)}
                    </span>
                    <span className="text-xs text-slate-500 font-medium">
                      {selectedDay.weekday}
                    </span>
                  </div>
                )}
              </div>

              {selectedDay && (
                <div className="space-y-4 text-xs">
                  {/* Validation Actual Sales (hidden in live test mode) */}
                  {!isTestMode && (
                    <div className="bg-slate-50 rounded-lg p-3.5 space-y-2.5 border border-slate-200/80">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                        Daily Total Real Sales
                      </span>
                      <TwoLineMetric
                        units={selectedDay.sales}
                        price={effectivePrice}
                        exactDollars={selectedDay.revenue_sales}
                        valueClass="text-2xl font-black text-[#0F1B2D] leading-tight"
                        unitClass="text-xs font-medium text-slate-400 mt-0.5"
                      />

                      <div className="pt-2 border-t border-slate-200/60 space-y-1 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">vs average day:</span>
                          <span
                            className={`font-semibold ${
                              selectedDay.vs_average_pct >= 0
                                ? 'text-emerald-600'
                                : 'text-amber-600'
                            }`}
                          >
                            {selectedDay.vs_average_pct >= 0 ? '+' : ''}
                            {selectedDay.vs_average_pct}%
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Rank:</span>
                          <span className="font-semibold text-slate-800">
                            {selectedDay.rank} of {days.length}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Forward Model Forecasts */}
                  <div className="space-y-2">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">
                      {isTestMode ? 'Forward Demand Forecast' : 'Model Comparisons'}
                    </span>

                    {showH7 && (
                      <div className="bg-white p-3 rounded border border-slate-200/80 flex items-start justify-between gap-2">
                        <div>
                          <span className="font-bold text-[#0f6c64] block">
                            7-Day Model (H7)
                          </span>
                          {!isTestMode && selectedDay.error_7 != null ? (
                            <span
                              className={`text-[11px] font-mono font-medium ${
                                selectedDay.error_7 >= 0 ? 'text-emerald-600' : 'text-amber-600'
                              }`}
                            >
                              Error: {selectedDay.error_7 >= 0 ? '+' : ''}
                              {selectedDay.error_7?.toLocaleString()} units (
                              {selectedDay.error_pct_7 >= 0 ? '+' : ''}
                              {selectedDay.error_pct_7}%)
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">
                              {selectedDay.pred_7 != null ? 'Short-term horizon' : 'Outside 7-day window'}
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          {selectedDay.pred_7 != null ? (
                            <TwoLineMetric
                              units={selectedDay.pred_7}
                              price={effectivePrice}
                              exactDollars={selectedDay.revenue_pred_7}
                              valueClass="text-sm font-bold text-slate-900"
                              unitClass="text-[11px] text-slate-400"
                            />
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </div>
                      </div>
                    )}

                    {showH28 && (
                      <div className="bg-white p-3 rounded border border-slate-200/80 flex items-start justify-between gap-2">
                        <div>
                          <span className="font-bold text-[#a06304] block">
                            28-Day Model (H28)
                          </span>
                          {!isTestMode && selectedDay.error_28 != null ? (
                            <span
                              className={`text-[11px] font-mono font-medium ${
                                selectedDay.error_28 >= 0 ? 'text-emerald-600' : 'text-amber-600'
                              }`}
                            >
                              Error: {selectedDay.error_28 >= 0 ? '+' : ''}
                              {selectedDay.error_28?.toLocaleString()} units (
                              {selectedDay.error_pct_28 >= 0 ? '+' : ''}
                              {selectedDay.error_pct_28}%)
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-400">28-day horizon</span>
                          )}
                        </div>
                        <div className="text-right">
                          <TwoLineMetric
                            units={selectedDay.pred_28}
                            price={effectivePrice}
                            exactDollars={selectedDay.revenue_pred_28}
                            valueClass="text-sm font-bold text-slate-900"
                            unitClass="text-[11px] text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Baseline (validation only) */}
                  {!isTestMode && (
                    <div className="bg-slate-50 rounded p-3 border border-slate-200/80 flex items-center justify-between gap-2">
                      <span className="text-slate-600 font-medium">
                        Baseline (same day last week)
                      </span>
                      <div className="text-right">
                        <TwoLineMetric
                          units={selectedDay.baseline}
                          price={effectivePrice}
                          exactDollars={selectedDay.revenue_baseline}
                          valueClass="text-xs font-bold text-slate-900"
                          unitClass="text-[11px] text-slate-400"
                        />
                      </div>
                    </div>
                  )}

                  {/* Calendar Context */}
                  <div className="space-y-1.5">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-blue-500" />
                      Calendar Context
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="bg-slate-50 border border-slate-200/80 rounded p-2">
                        <span className="text-slate-500 block text-[10px]">SNAP Day</span>
                        <span className="font-bold text-slate-900">
                          {selectedDay.snap ? 'Yes (Active)' : 'No'}
                        </span>
                      </div>
                      <div className="bg-slate-50 border border-slate-200/80 rounded p-2">
                        <span className="text-slate-500 block text-[10px]">Event</span>
                        <span className="font-semibold text-slate-800 truncate block">
                          {selectedDay.event_name
                            ? `${selectedDay.event_name} (${selectedDay.event_type || 'General'})`
                            : 'None'}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Data Summary Card */}
          {forecastData.summary && (
            <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-4">
              <div className="border-b border-slate-100 pb-2 flex items-center justify-between">
                <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider flex items-center gap-1.5">
                  <BarChart3 className="w-4 h-4 text-blue-600" />
                  {isTestMode ? 'Forward Forecast Summary' : 'Data Summary'}
                </h2>
                <span className="text-[11px] text-slate-500">
                  ${Number(effectivePrice).toFixed(2)}/unit avg
                </span>
              </div>

              <div className={`grid grid-cols-1 ${isTestMode ? 'md:grid-cols-2' : 'md:grid-cols-3'} gap-6 text-xs`}>
                {/* Period */}
                <div className="bg-slate-50 border border-slate-200/80 rounded p-3.5 space-y-2">
                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block border-b border-slate-200/60 pb-1">
                    Period
                  </span>
                  <div className="space-y-1.5">
                    <div className="flex justify-between">
                      <span className="text-slate-500">Start date:</span>
                      <span className="font-semibold text-slate-900">
                        {formatDateDisplay(forecastData.summary.period?.min_date)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">End date:</span>
                      <span className="font-semibold text-slate-900">
                        {formatDateDisplay(forecastData.summary.period?.max_date)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Days:</span>
                      <span className="font-semibold text-slate-900">
                        {forecastData.summary.period?.days}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">Items:</span>
                      <span className="font-semibold text-slate-900">
                        {forecastData.summary.period?.items?.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Volume (Validation only) */}
                {!isTestMode && forecastData.summary.volume && (
                  <div className="bg-slate-50 border border-slate-200/80 rounded p-3.5 space-y-2">
                    <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block border-b border-slate-200/60 pb-1">
                      Volume
                    </span>
                    <div className="space-y-2">
                      <div className="flex items-start justify-between">
                        <span className="text-slate-500">Total sales:</span>
                        <div className="text-right">
                          <TwoLineMetric
                            units={forecastData.summary.volume?.total_sales}
                            price={effectivePrice}
                            exactDollars={forecastData.summary.volume?.total_revenue}
                            valueClass="font-semibold text-slate-900"
                            unitClass="text-[10px] text-slate-400"
                          />
                        </div>
                      </div>
                      <div className="flex items-start justify-between">
                        <span className="text-slate-500">Avg per day:</span>
                        <div className="text-right">
                          <TwoLineMetric
                            units={forecastData.summary.volume?.avg_per_day}
                            price={effectivePrice}
                            exactDollars={forecastData.summary.volume?.avg_revenue_per_day}
                            valueClass="font-semibold text-slate-900"
                            unitClass="text-[10px] text-slate-400"
                          />
                        </div>
                      </div>
                      <div className="flex items-start justify-between">
                        <span className="text-slate-500">Median per day:</span>
                        <div className="text-right">
                          <TwoLineMetric
                            units={forecastData.summary.volume?.median_per_day}
                            price={effectivePrice}
                            exactDollars={forecastData.summary.volume?.median_revenue_per_day}
                            valueClass="font-semibold text-slate-900"
                            unitClass="text-[10px] text-slate-400"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Model Totals */}
                <div className="bg-slate-50 border border-slate-200/80 rounded p-3.5 space-y-2">
                  <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider block border-b border-slate-200/60 pb-1">
                    {isTestMode ? 'Expected Forward Demand' : 'Model Totals'}
                  </span>
                  <div className="space-y-2">
                    {!isTestMode && (
                      <div className="flex items-start justify-between">
                        <span className="text-slate-500">Actual total:</span>
                        <div className="text-right">
                          <TwoLineMetric
                            units={forecastData.summary.model_totals?.actual}
                            price={effectivePrice}
                            exactDollars={forecastData.summary.model_totals?.revenue_actual}
                            valueClass="font-bold text-[#0F1B2D]"
                            unitClass="text-[10px] text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                    {showH7 && (
                      <div className={`flex items-start justify-between ${!isTestMode ? 'border-t border-slate-200/60 pt-1.5' : ''}`}>
                        <div>
                          <span className="text-slate-500 block">
                            H7 total ({forecastData.summary.model_totals?.h7_days || 7}d):
                          </span>
                          {!isTestMode && (
                            <span className="text-[10px] text-slate-400">
                              {forecastData.summary.model_totals?.pred_7_diff_pct >= 0 ? '+' : ''}
                              {forecastData.summary.model_totals?.pred_7_diff_pct}% vs actual
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          <TwoLineMetric
                            units={forecastData.summary.model_totals?.pred_7}
                            price={effectivePrice}
                            exactDollars={forecastData.summary.model_totals?.revenue_pred_7}
                            valueClass="font-bold text-[#0f6c64]"
                            unitClass="text-[10px] text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                    {showH28 && (
                      <div className="flex items-start justify-between border-t border-slate-200/60 pt-1.5">
                        <div>
                          <span className="text-slate-500 block">H28 total:</span>
                          {!isTestMode && (
                            <span className="text-[10px] text-slate-400">
                              {forecastData.summary.model_totals?.pred_28_diff_pct >= 0 ? '+' : ''}
                              {forecastData.summary.model_totals?.pred_28_diff_pct}% vs actual
                            </span>
                          )}
                        </div>
                        <div className="text-right">
                          <TwoLineMetric
                            units={forecastData.summary.model_totals?.pred_28}
                            price={effectivePrice}
                            exactDollars={forecastData.summary.model_totals?.revenue_pred_28}
                            valueClass="font-bold text-[#a06304]"
                            unitClass="text-[10px] text-slate-400"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
