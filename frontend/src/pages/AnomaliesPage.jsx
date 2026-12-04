import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  RefreshCw,
  AlertCircle,
  Search,
  ArrowUpDown,
  Info,
  X,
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
import { getAnomalies, getAnomalyThresholds, getForecastLastMonth } from '../api.js';
import {
  VALID_MIN_DATE,
  VALID_MAX_DATE,
  clampDate,
  formatDateDisplay,
  formatShortDate,
} from '../utils/formatters.js';

const GROUP_PILLS = [
  { id: '', label: 'All' },
  { id: 'Slow Sellers', label: 'Slow' },
  { id: 'Medium Sellers', label: 'Medium' },
  { id: 'Fast Sellers', label: 'Fast' },
];

const DIRECTION_PILLS = [
  { id: '', label: 'All' },
  { id: 'spike', label: 'Spike' },
  { id: 'drop', label: 'Drop' },
];

export function AnomaliesPage({ today, onChangeToday, items = [] }) {
  // Thresholds metadata from /api/anomaly-thresholds
  const [thresholds, setThresholds] = useState(null);
  const [thresholdsError, setThresholdsError] = useState(null);

  // Anomalies data from /api/anomalies
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Filters
  const [groupFilter, setGroupFilter] = useState('');
  const [directionFilter, setDirectionFilter] = useState('');
  const [reasonFilter, setReasonFilter] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [selectedItemId, setSelectedItemId] = useState('');
  const [highlightedDate, setHighlightedDate] = useState(null);
  const chartSectionRef = useRef(null);

  // Sorting & pagination
  const [sortCol, setSortCol] = useState('severity');
  const [sortAsc, setSortAsc] = useState(false);
  const [visibleCount, setVisibleCount] = useState(25);

  // Item chart data from /api/forecast/last-month
  const [itemChartRaw, setItemChartRaw] = useState(null);
  const [itemChartLoading, setItemChartLoading] = useState(false);
  const [itemChartError, setItemChartError] = useState(null);

  async function loadThresholds() {
    setThresholdsError(null);
    try {
      const res = await getAnomalyThresholds();
      setThresholds(res);
    } catch (err) {
      setThresholdsError(err.message || 'Unable to load group thresholds.');
    }
  }

  const safeToday = clampDate(today, VALID_MIN_DATE, VALID_MAX_DATE) || VALID_MAX_DATE;

  async function loadAnomalies() {
    setLoading(true);
    setError(null);
    try {
      const res = await getAnomalies(safeToday, {
        itemId: selectedItemId,
        group: groupFilter,
        direction: directionFilter,
        reason: reasonFilter,
        limit: 500,
      });
      setData(res);
      setVisibleCount(25);
    } catch (err) {
      setError(err.message || 'Unable to load anomalies.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadThresholds();
  }, []);

  useEffect(() => {
    loadAnomalies();
  }, [today, selectedItemId, groupFilter, directionFilter, reasonFilter]);

  useEffect(() => {
    if (!selectedItemId) {
      setItemChartRaw(null);
      return;
    }
    let cancelled = false;
    async function loadItemSeries() {
      setItemChartLoading(true);
      setItemChartError(null);
      try {
        const res = await getForecastLastMonth(selectedItemId);
        if (!cancelled) setItemChartRaw(res);
      } catch (err) {
        if (!cancelled) setItemChartError(err.message || 'Unable to load item chart.');
      } finally {
        if (!cancelled) setItemChartLoading(false);
      }
    }
    loadItemSeries();
    return () => {
      cancelled = true;
    };
  }, [selectedItemId]);

  const filteredItemOptions = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return (items || [])
      .filter((it) => {
        if (groupFilter && it.group !== groupFilter) return false;
        if (q && !it.item_id.toLowerCase().includes(q)) return false;
        return true;
      })
      .slice(0, 100);
  }, [items, groupFilter, itemSearch]);

  const reasonOptions = useMemo(() => {
    const byReason = data?.summary?.by_reason || {};
    const keys = Object.keys(byReason).filter((k) => k && k !== 'None');
    const defaults = ['Price change', 'Event', 'SNAP day', 'Unexplained'];
    return Array.from(new Set([...keys, ...defaults]));
  }, [data]);

  const sortedRows = useMemo(() => {
    const list = [...(data?.anomalies || [])];
    list.sort((a, b) => {
      const va = a[sortCol];
      const vb = b[sortCol];
      let cmp = 0;
      if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb;
      } else {
        cmp = String(va ?? '').localeCompare(String(vb ?? ''));
      }
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [data, sortCol, sortAsc]);

  const visibleRows = useMemo(
    () => sortedRows.slice(0, visibleCount),
    [sortedRows, visibleCount]
  );

  function handleSort(col) {
    if (sortCol === col) {
      setSortAsc((prev) => !prev);
    } else {
      setSortCol(col);
      setSortAsc(col === 'item_id' || col === 'date' || col === 'group' || col === 'reason');
    }
  }

  // Build item chart data up to `today`
  const itemChartData = useMemo(() => {
    if (!itemChartRaw?.days) return [];
    return itemChartRaw.days
      .filter((d) => d.date <= today)
      .map((d) => ({
        date: d.date,
        dateLabel: formatShortDate(d.date),
        actual: d.actual,
        forecast: d.pred_7,
        isAnomaly: Boolean(d.anomaly?.is_anomaly),
        direction: d.anomaly?.direction,
        reason: d.anomaly?.reason,
      }));
  }, [itemChartRaw, today]);

  const renderActualDot = (dotProps) => {
    const { cx, cy, payload } = dotProps;
    if (cx == null || cy == null) return null;
    if (payload.isAnomaly) {
      const isHi = payload.date === highlightedDate;
      return (
        <g key={`anom-${payload.date}`}>
          <circle
            cx={cx}
            cy={cy}
            r={isHi ? 7 : 5}
            fill="#DC2626"
            stroke="#FFFFFF"
            strokeWidth={2}
          />
          {isHi && (
            <circle cx={cx} cy={cy} r={10} fill="none" stroke="#DC2626" strokeWidth={1.5} />
          )}
        </g>
      );
    }
    return <circle key={`norm-${payload.date}`} cx={cx} cy={cy} r={2.5} fill="#0F1B2D" />;
  };

  function AnomalyChartTooltip({ active, payload }) {
    if (!active || !payload || !payload.length) return null;
    const d = payload[0]?.payload;
    if (!d) return null;
    return (
      <div className="bg-slate-900 text-white rounded-lg p-3 shadow-lg text-xs space-y-1.5 border border-slate-700 min-w-[190px] tabular-nums">
        <div className="font-semibold text-slate-200 border-b border-slate-700 pb-1 flex items-center justify-between gap-3">
          <span>{d.date}</span>
          {d.isAnomaly && (
            <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-300 text-[10px] font-bold uppercase">
              {d.direction || 'Anomaly'}
            </span>
          )}
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-slate-300">Actual:</span>
          <span className="font-bold">{d.actual} units</span>
        </div>
        <div className="flex justify-between gap-4">
          <span className="text-[#2EC4B6]">Forecast (H7):</span>
          <span className="font-bold text-[#2EC4B6]">{Number(d.forecast).toFixed(1)} units</span>
        </div>
        {d.isAnomaly && d.reason && (
          <div className="text-[11px] text-amber-300 pt-0.5 border-t border-slate-800">
            Reason: {d.reason}
          </div>
        )}
      </div>
    );
  }

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pb-4 border-b border-slate-200">
        <div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
            Demand Anomalies
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Anomalies are shown up to and including <strong>{formatDateDisplay(today)}</strong>{' '}
            (Store 01 · California).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div className="flex items-center gap-1.5 text-xs bg-white border border-slate-300 rounded px-2.5 py-1">
            <label htmlFor="anomalies-today" className="font-semibold text-slate-600">
              Today:
            </label>
            <input
              id="anomalies-today"
              type="date"
              value={safeToday}
              min={VALID_MIN_DATE}
              max={VALID_MAX_DATE}
              onChange={(e) => {
                const clamped = clampDate(e.target.value, VALID_MIN_DATE, VALID_MAX_DATE);
                if (clamped && onChangeToday) onChangeToday(clamped);
              }}
              onBlur={(e) => {
                const clamped = clampDate(e.target.value, VALID_MIN_DATE, VALID_MAX_DATE) || VALID_MAX_DATE;
                if (onChangeToday) onChangeToday(clamped);
              }}
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
            />
          </div>

          <button
            type="button"
            onClick={() => {
              loadThresholds();
              loadAnomalies();
            }}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-300 hover:bg-slate-50 rounded text-xs font-semibold text-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Top Explanation Card from /api/anomaly-thresholds */}
      <div className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-3">
        <div className="flex items-start gap-2.5">
          <Info className="w-4 h-4 text-blue-600 flex-shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
              How Anomalies Are Detected
            </h2>
            <p className="text-xs text-slate-600">
              {thresholds?.rule_description ||
                'An anomaly is a day when real sales differ from the forecast by more than the item’s seller group limit (3x usual group error, minimum 3 units).'}
            </p>
          </div>
        </div>

        {thresholdsError ? (
          <p className="text-xs text-red-600">{thresholdsError}</p>
        ) : (
          thresholds?.groups && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1 tabular-nums">
              {thresholds.groups.map((g) => (
                <div
                  key={g.group}
                  className="bg-slate-50/80 border border-slate-200/80 rounded-lg p-3 flex items-center justify-between text-xs"
                >
                  <div>
                    <span className="font-bold text-slate-900 block">{g.group}</span>
                    <span className="text-[11px] text-slate-500">
                      {g.item_count?.toLocaleString()} items · normal error ±
                      {Number(g.normal_error_std).toFixed(1)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 uppercase block">Limit</span>
                    <span className="text-sm font-bold text-blue-700">
                      {Number(g.effective_threshold).toFixed(1)} units
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )
        )}
      </div>

      {/* Summary Cards from API summary */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 tabular-nums">
          <div className="bg-white border border-slate-200/80 rounded-xl p-4 shadow-sm">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Total Anomalies
            </span>
            <div className="text-2xl font-bold text-slate-900 mt-1">
              {summary.total?.toLocaleString()}
            </div>
            <span className="text-[11px] text-slate-500">
              Showing {visibleRows.length} of {sortedRows.length}
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded p-4 shadow-xs">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              Spikes vs Drops
            </span>
            <div className="flex items-center gap-3 mt-1">
              <span className="text-lg font-bold text-red-600">
                {summary.spikes?.toLocaleString()} spikes
              </span>
              <span className="text-slate-300">/</span>
              <span className="text-lg font-bold text-blue-600">
                {summary.drops?.toLocaleString()} drops
              </span>
            </div>
            <span className="text-[11px] text-slate-500">Sales above vs below forecast</span>
          </div>

          <div className="bg-white border border-slate-200 rounded p-4 shadow-xs">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              By Seller Group
            </span>
            <div className="mt-1.5 space-y-0.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Slow Sellers:</span>
                <span className="font-semibold text-slate-900">
                  {summary.by_group?.['Slow Sellers'] ?? 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Medium Sellers:</span>
                <span className="font-semibold text-slate-900">
                  {summary.by_group?.['Medium Sellers'] ?? 0}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Fast Sellers:</span>
                <span className="font-semibold text-slate-900">
                  {summary.by_group?.['Fast Sellers'] ?? 0}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded p-4 shadow-xs">
            <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
              By Reason
            </span>
            <div className="mt-1.5 space-y-0.5 text-xs">
              {Object.entries(summary.by_reason || {})
                .slice(0, 3)
                .map(([rKey, rVal]) => (
                  <div key={rKey} className="flex justify-between">
                    <span className="text-slate-500 truncate mr-2">{rKey}:</span>
                    <span className="font-semibold text-slate-900">{rVal}</span>
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white border border-slate-200 rounded p-4 shadow-xs space-y-3 text-xs">
        <div className="flex flex-wrap items-center gap-3 justify-between">
          {/* Group Pill Filter */}
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
            <span className="text-[11px] font-semibold text-slate-500 px-1.5">Group:</span>
            {GROUP_PILLS.map((pill) => (
              <button
                key={pill.label}
                type="button"
                onClick={() => setGroupFilter(pill.id)}
                className={`px-3 py-1 rounded transition-colors ${
                  groupFilter === pill.id
                    ? 'bg-blue-600 text-white font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>

          {/* Direction Pill Filter */}
          <div className="inline-flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
            <span className="text-[11px] font-semibold text-slate-500 px-1.5">Direction:</span>
            {DIRECTION_PILLS.map((pill) => (
              <button
                key={pill.label}
                type="button"
                onClick={() => setDirectionFilter(pill.id)}
                className={`px-3 py-1 rounded transition-colors ${
                  directionFilter === pill.id
                    ? 'bg-slate-900 text-white font-semibold'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/80'
                }`}
              >
                {pill.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Reason Dropdown */}
          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="border border-slate-300 rounded px-2.5 py-1.5 bg-white focus:outline-none focus:ring-1 focus:ring-blue-500"
          >
            <option value="">Reason: All</option>
            {reasonOptions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>

          {/* Item Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              type="text"
              value={itemSearch}
              onChange={(e) => setItemSearch(e.target.value)}
              placeholder="Search item_id..."
              className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-500"
            />
          </div>

          {/* Item Selector */}
          <div className="flex items-center gap-1.5">
            <select
              value={selectedItemId}
              onChange={(e) => {
                setSelectedItemId(e.target.value);
                setHighlightedDate(null);
              }}
              className="flex-1 border border-slate-300 rounded px-2.5 py-1.5 bg-white font-mono focus:outline-none focus:ring-1 focus:ring-blue-500"
            >
              <option value="">All Items (Select to view chart)</option>
              {filteredItemOptions.map((it) => (
                <option key={it.item_id} value={it.item_id}>
                  {it.item_id} ({it.group})
                </option>
              ))}
            </select>
            {selectedItemId && (
              <button
                type="button"
                onClick={() => {
                  setSelectedItemId('');
                  setHighlightedDate(null);
                }}
                className="p-1.5 rounded border border-slate-300 text-slate-500 hover:text-slate-800 hover:bg-slate-50"
                title="Clear item selection"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Selected Item Chart */}
      {selectedItemId && (
        <div
          ref={chartSectionRef}
          className="bg-white border border-slate-200/80 rounded-xl p-5 shadow-sm space-y-3"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-2">
            <div>
              <h2 className="text-sm font-bold text-slate-900 font-mono">
                {selectedItemId} — Sales vs Forecast (up to {formatDateDisplay(today)})
              </h2>
              <p className="text-[11px] text-slate-500">
                Red dots mark anomaly days. Click any table row to highlight that day.
              </p>
            </div>
            {highlightedDate && (
              <span className="text-xs px-2 py-0.5 rounded bg-red-50 text-red-700 font-semibold">
                Highlighted: {highlightedDate}
              </span>
            )}
          </div>

          {itemChartLoading && (
            <div className="py-10 text-center text-xs text-slate-500">
              <RefreshCw className="w-5 h-5 animate-spin mx-auto text-blue-600 mb-1" />
              Loading item chart...
            </div>
          )}

          {!itemChartLoading && itemChartError && (
            <p className="text-xs text-red-600 py-4 text-center">{itemChartError}</p>
          )}

          {!itemChartLoading && !itemChartError && itemChartData.length > 0 && (
            <div className="h-[280px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={itemChartData} margin={{ top: 10, right: 12, left: 4, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E2E8F0" />
                  <XAxis
                    dataKey="dateLabel"
                    tick={{ fill: '#64748B', fontSize: 11 }}
                    tickLine={false}
                  />
                  <YAxis tick={{ fill: '#64748B', fontSize: 11 }} tickLine={false} />
                  <Tooltip content={<AnomalyChartTooltip />} />
                  {highlightedDate && (
                    <ReferenceLine
                      x={formatShortDate(highlightedDate)}
                      stroke="#DC2626"
                      strokeWidth={2}
                      strokeDasharray="3 3"
                    />
                  )}
                  <Line
                    type="linear"
                    dataKey="actual"
                    name="Actual sales"
                    stroke="#0F1B2D"
                    strokeWidth={2}
                    dot={renderActualDot}
                    isAnimationActive={false}
                  />
                  <Line
                    type="linear"
                    dataKey="forecast"
                    name="Forecast (H7)"
                    stroke="#2EC4B6"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div className="bg-white border border-slate-200 rounded p-12 text-center text-slate-600">
          <RefreshCw className="w-6 h-6 animate-spin mx-auto text-blue-600 mb-2" />
          <p className="text-sm font-medium">Loading anomaly records...</p>
        </div>
      )}

      {/* Error State with Retry */}
      {!loading && error && (
        <div className="bg-white border border-red-200 rounded p-6 text-center space-y-3">
          <AlertCircle className="w-8 h-8 text-red-500 mx-auto" />
          <h2 className="text-sm font-bold text-slate-900">Failed to load anomalies</h2>
          <p className="text-xs text-red-700 max-w-md mx-auto">{error}</p>
          <button
            type="button"
            onClick={loadAnomalies}
            className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold rounded"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Table */}
      {!loading && !error && (
        <div className="bg-white border border-slate-200/80 rounded-xl shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider text-[10px] font-bold">
                <tr>
                  {[
                    { key: 'item_id', label: 'Item', align: 'text-left' },
                    { key: 'date', label: 'Date', align: 'text-left' },
                    { key: 'sales', label: 'Sales', align: 'text-right' },
                    { key: 'forecast', label: 'Forecast', align: 'text-right' },
                    { key: 'residual', label: 'Difference', align: 'text-right' },
                    { key: 'threshold', label: 'Limit', align: 'text-right' },
                    { key: 'severity', label: 'Severity', align: 'text-right' },
                    { key: 'group', label: 'Group', align: 'text-left' },
                    { key: 'reason', label: 'Reason', align: 'text-left' },
                  ].map((col) => (
                    <th
                      key={col.key}
                      onClick={() => handleSort(col.key)}
                      className={`px-4 py-3 ${col.align} cursor-pointer select-none hover:text-slate-800`}
                    >
                      <span className="inline-flex items-center gap-1">
                        {col.label}
                        <ArrowUpDown className="w-3 h-3 opacity-50" />
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {visibleRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-10 text-center text-slate-500">
                      No anomalies for these filters
                    </td>
                  </tr>
                ) : (
                  visibleRows.map((row, idx) => {
                    const isSpike = row.direction === 'spike';
                    const isSelectedRow =
                      row.item_id === selectedItemId && row.date === highlightedDate;
                    return (
                      <tr
                        key={`${row.item_id}-${row.date}-${idx}`}
                        onClick={() => {
                          setSelectedItemId(row.item_id);
                          setHighlightedDate(row.date);
                          setTimeout(() => {
                            chartSectionRef.current?.scrollIntoView({
                              behavior: 'smooth',
                              block: 'nearest',
                            });
                          }, 80);
                        }}
                        className={`cursor-pointer transition-colors tabular-nums ${
                          isSelectedRow ? 'bg-blue-50/80 ring-1 ring-inset ring-blue-200' : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">
                          {row.item_id}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          {row.date}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                          {row.sales} units
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {Number(row.forecast).toFixed(1)} units
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-mono font-bold ${
                            isSpike ? 'text-red-600' : 'text-blue-600'
                          }`}
                        >
                          {row.residual >= 0 ? '+' : ''}
                          {Number(row.residual).toFixed(1)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600">
                          {Number(row.threshold).toFixed(1)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold text-slate-900">
                          {Number(row.severity).toFixed(1)}x the limit
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{row.group}</td>
                        <td className="px-4 py-2.5 text-slate-700">{row.reason}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600">
            <span className="italic text-slate-500">The reasons are hints, not proof.</span>
            {visibleCount < sortedRows.length && (
              <button
                type="button"
                onClick={() => setVisibleCount((c) => c + 25)}
                className="px-3 py-1 rounded border border-slate-300 bg-white hover:bg-slate-100 font-semibold text-slate-700 self-start sm:self-auto"
              >
                Show more ({sortedRows.length - visibleCount} remaining)
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
