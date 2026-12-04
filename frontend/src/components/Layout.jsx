import React, { useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  TrendingUp,
  AlertTriangle,
  PackageCheck,
  Layers,
  Store,
  Menu,
  X,
  WifiOff,
  RefreshCw,
} from 'lucide-react';

const NAV_ITEMS = [
  { name: 'Forecast', path: '/forecast', icon: TrendingUp },
  { name: 'Anomalies', path: '/anomalies', icon: AlertTriangle },
  { name: 'Reorder', path: '/reorder', icon: PackageCheck },
];

export function Layout({
  backendStatus,
  onRetryHealth,
  children,
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const location = useLocation();
  const activeNav = NAV_ITEMS.find((n) => n.path === location.pathname) || NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col antialiased">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-900/50 lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed top-0 bottom-0 left-0 z-50 w-64 bg-slate-900 text-slate-200 border-r border-slate-800 flex flex-col transition-transform duration-200 lg:translate-x-0 ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="h-16 px-5 flex items-center justify-between border-b border-slate-800 bg-slate-950/40">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded bg-blue-600 flex items-center justify-center text-white">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="text-base font-bold text-white leading-tight">
                Demand<span className="text-blue-400">Lens</span>
              </div>
              <p className="text-[10px] text-slate-400 uppercase tracking-wider">
                Store Intelligence
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="p-1 rounded text-slate-400 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Store Badge */}
        <div className="mx-4 my-3 px-3 py-2 rounded bg-slate-800/80 border border-slate-700/60 flex items-center justify-between text-xs">
          <div className="flex items-center gap-2 text-slate-200">
            <Store className="w-3.5 h-3.5 text-blue-400" />
            <span className="font-medium">Store 01</span>
          </div>
          <span className="px-1.5 py-0.5 rounded bg-blue-900/60 text-blue-300 text-[10px] font-semibold">
            California
          </span>
        </div>

        {/* Navigation */}
        <nav className="flex-1 px-3 py-2 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.path}
                to={item.path}
                onClick={() => setSidebarOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded text-xs font-medium transition-colors ${
                    isActive
                      ? 'bg-blue-600 text-white font-semibold shadow-sm'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`
                }
              >
                <Icon className="w-4 h-4 flex-shrink-0" />
                <span>{item.name}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/30 text-[11px] text-slate-400 space-y-1.5">
          <div className="flex items-center justify-between">
            <span>Models:</span>
            <span className="text-blue-400 font-medium">LightGBM (H7 / H28)</span>
          </div>
          <div className="flex items-center justify-between">
            <span>Backend:</span>
            <span
              className={`font-medium flex items-center gap-1.5 ${
                backendStatus === 'online'
                  ? 'text-emerald-400'
                  : backendStatus === 'checking'
                  ? 'text-slate-400'
                  : 'text-red-400'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  backendStatus === 'online'
                    ? 'bg-emerald-400'
                    : backendStatus === 'checking'
                    ? 'bg-slate-400'
                    : 'bg-red-400'
                }`}
              />
              {backendStatus === 'online'
                ? 'Connected'
                : backendStatus === 'checking'
                ? 'Connecting...'
                : 'Offline'}
            </span>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="lg:pl-64 flex flex-col flex-1 min-w-0">
        {/* Top Header */}
        <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200/80">
          <div className="h-14 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setSidebarOpen(true)}
                className="p-2 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 lg:hidden transition-colors"
                aria-label="Open navigation menu"
              >
                <Menu className="w-5 h-5" />
              </button>
              <div className="flex items-center gap-2.5">
                <div>
                  <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block leading-none">
                    Store 01
                  </span>
                  <span className="text-sm font-bold text-slate-900">
                    California
                  </span>
                </div>
                <span className="hidden sm:inline-block h-4 w-px bg-slate-200" />
                <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-slate-500">
                  {activeNav.name}
                </span>
              </div>
            </div>

            <div className="hidden sm:flex items-center gap-2 text-[11px] font-medium text-slate-500">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border ${
                  backendStatus === 'online'
                    ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                    : backendStatus === 'checking'
                    ? 'bg-slate-50 border-slate-200 text-slate-500'
                    : 'bg-red-50 border-red-200 text-red-700'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    backendStatus === 'online'
                      ? 'bg-emerald-500'
                      : backendStatus === 'checking'
                      ? 'bg-slate-400'
                      : 'bg-red-500'
                  }`}
                />
                {backendStatus === 'online'
                  ? 'API Connected'
                  : backendStatus === 'checking'
                  ? 'Connecting'
                  : 'API Offline'}
              </span>
            </div>
          </div>
        </header>

        {/* Offline / Backend Unavailable Banner */}
        {backendStatus === 'offline' && (
          <div className="bg-red-50 border-b border-red-200 px-4 sm:px-6 lg:px-8 py-3">
            <div className="max-w-7xl mx-auto flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-red-800">
              <div className="flex items-center gap-2">
                <WifiOff className="w-4 h-4 text-red-600 flex-shrink-0" />
                <span>
                  <strong>Backend unavailable:</strong> The Flask API server is offline or unreachable. Start the backend server and retry.
                </span>
              </div>
              <button
                type="button"
                onClick={onRetryHealth}
                className="inline-flex items-center gap-1.5 px-3 py-1 bg-red-600 hover:bg-red-700 text-white font-semibold rounded text-xs self-start sm:self-auto"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Retry Connection
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
