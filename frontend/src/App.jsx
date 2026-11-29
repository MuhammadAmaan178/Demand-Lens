import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  useLocation,
  useNavigate,
} from 'react-router-dom';
import { ArrowUp, ArrowDown } from 'lucide-react';
import { Layout } from './components/Layout.jsx';
import { ForecastExplorer } from './pages/ForecastExplorer.jsx';
import { AnomaliesPage } from './pages/AnomaliesPage.jsx';
import { ReorderPage } from './pages/ReorderPage.jsx';
import { getHealth, getItems } from './api.js';

const TAB_ORDER = [
  { path: '/forecast', label: 'Forecast' },
  { path: '/anomalies', label: 'Anomalies' },
  { path: '/reorder', label: 'Reorder' },
];

const OVERSCROLL_THRESHOLD = 150;

function isInteractiveOrSelecting(target) {
  const sel = window.getSelection();
  if (sel && sel.toString().length > 0) return true;
  if (!target || !(target instanceof Element)) return false;
  if (target.closest('input, select, textarea, button, [role="slider"]')) {
    return true;
  }
  // Ignore if inside an inner vertically-scrollable container
  let el = target;
  while (el && el !== document.body) {
    const style = window.getComputedStyle(el);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      el.scrollHeight > el.clientHeight + 4
    ) {
      return true;
    }
    el = el.parentElement;
  }
  return false;
}

function DashboardRoutes({
  today,
  setToday,
  valToday,
  setValToday,
  selectedCategory,
  setSelectedCategory,
  selectedSellerType,
  setSelectedSellerType,
  items,
  backendStatus,
  checkHealthAndItems,
}) {
  const location = useLocation();
  const navigate = useNavigate();

  const currentIndex = Math.max(
    0,
    TAB_ORDER.findIndex((t) => t.path === location.pathname)
  );

  const prevIndexRef = useRef(currentIndex);
  const [transitionDir, setTransitionDir] = useState('forward');
  const [overscrollHint, setOverscrollHint] = useState(null); // { dir: 'next'|'prev', label, progress }

  const overscrollRef = useRef({ delta: 0, dir: null });
  const decayTimerRef = useRef(null);
  const cooldownUntilRef = useRef(0);
  const touchStartYRef = useRef(null);

  useEffect(() => {
    if (currentIndex !== prevIndexRef.current) {
      setTransitionDir(currentIndex > prevIndexRef.current ? 'forward' : 'backward');
      prevIndexRef.current = currentIndex;
      window.scrollTo({ top: 0, behavior: 'instant' });
      overscrollRef.current = { delta: 0, dir: null };
      setOverscrollHint(null);
      cooldownUntilRef.current = Date.now() + 850;
    }
  }, [currentIndex]);

  useEffect(() => {
    const resetOverscroll = () => {
      overscrollRef.current = { delta: 0, dir: null };
      setOverscrollHint(null);
    };

    const scheduleDecay = () => {
      if (decayTimerRef.current) clearTimeout(decayTimerRef.current);
      decayTimerRef.current = setTimeout(resetOverscroll, 350);
    };

    const applyOverscroll = (dir, amount) => {
      const targetIdx = dir === 'next' ? currentIndex + 1 : currentIndex - 1;
      if (targetIdx < 0 || targetIdx >= TAB_ORDER.length) {
        resetOverscroll();
        return;
      }

      if (overscrollRef.current.dir !== dir) {
        overscrollRef.current = { delta: 0, dir };
      }
      overscrollRef.current.delta += amount;
      const progress = Math.min(1, overscrollRef.current.delta / OVERSCROLL_THRESHOLD);
      setOverscrollHint({
        dir,
        label: TAB_ORDER[targetIdx].label,
        progress,
      });

      if (overscrollRef.current.delta >= OVERSCROLL_THRESHOLD) {
        cooldownUntilRef.current = Date.now() + 900;
        resetOverscroll();
        navigate(TAB_ORDER[targetIdx].path);
      } else {
        scheduleDecay();
      }
    };

    const handleWheel = (e) => {
      if (Date.now() < cooldownUntilRef.current) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;
      if (isInteractiveOrSelecting(e.target)) return;

      const atTop = window.scrollY <= 1;
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;

      if (atBottom && e.deltaY > 0 && currentIndex < TAB_ORDER.length - 1) {
        applyOverscroll('next', Math.abs(e.deltaY));
      } else if (atTop && e.deltaY < 0 && currentIndex > 0) {
        applyOverscroll('prev', Math.abs(e.deltaY));
      } else if (overscrollRef.current.delta > 0) {
        resetOverscroll();
      }
    };

    const handleTouchStart = (e) => {
      if (e.touches.length !== 1 || isInteractiveOrSelecting(e.target)) {
        touchStartYRef.current = null;
        return;
      }
      touchStartYRef.current = e.touches[0].clientY;
    };

    const handleTouchMove = (e) => {
      if (touchStartYRef.current == null || Date.now() < cooldownUntilRef.current) {
        return;
      }
      const dy = touchStartYRef.current - e.touches[0].clientY;
      touchStartYRef.current = e.touches[0].clientY;
      const atTop = window.scrollY <= 1;
      const atBottom =
        window.innerHeight + window.scrollY >=
        document.documentElement.scrollHeight - 2;

      if (atBottom && dy > 4 && currentIndex < TAB_ORDER.length - 1) {
        applyOverscroll('next', dy * 1.4);
      } else if (atTop && dy < -4 && currentIndex > 0) {
        applyOverscroll('prev', Math.abs(dy) * 1.4);
      }
    };

    const handleTouchEnd = () => {
      touchStartYRef.current = null;
    };

    window.addEventListener('wheel', handleWheel, { passive: true });
    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchmove', handleTouchMove, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });

    return () => {
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', handleTouchEnd);
      if (decayTimerRef.current) clearTimeout(decayTimerRef.current);
    };
  }, [currentIndex, navigate]);

  return (
    <Layout backendStatus={backendStatus} onRetryHealth={checkHealthAndItems}>
      {/* Subtle top/bottom overscroll boundary indicator */}
      {overscrollHint && (
        <div
          className={`fixed left-1/2 -translate-x-1/2 z-40 px-3.5 py-2 rounded-full bg-slate-900/90 text-white text-xs font-medium shadow-lg flex flex-col items-center gap-1 pointer-events-none transition-opacity ${
            overscrollHint.dir === 'prev' ? 'top-20' : 'bottom-5'
          }`}
        >
          <div className="flex items-center gap-1.5">
            {overscrollHint.dir === 'prev' ? (
              <ArrowUp className="w-3.5 h-3.5 text-blue-400" />
            ) : (
              <ArrowDown className="w-3.5 h-3.5 text-blue-400" />
            )}
            <span>
              {overscrollHint.dir === 'prev'
                ? `Previous: ${overscrollHint.label}`
                : `Next: ${overscrollHint.label}`}
            </span>
          </div>
          <div className="w-28 h-1 bg-slate-700 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-400 transition-all duration-75"
              style={{ width: `${Math.round(overscrollHint.progress * 100)}%` }}
            />
          </div>
        </div>
      )}

      <div
        key={location.pathname}
        className={
          transitionDir === 'forward'
            ? 'animate-tab-forward'
            : 'animate-tab-backward'
        }
      >
        <Routes location={location}>
          <Route path="/" element={<Navigate to="/forecast" replace />} />
          <Route
            path="/forecast"
            element={
              <ForecastExplorer
                today={today}
                onChangeToday={setToday}
                valToday={valToday}
                onChangeValToday={setValToday}
                selectedCategory={selectedCategory}
                onChangeCategory={setSelectedCategory}
                selectedSellerType={selectedSellerType}
                onChangeSellerType={setSelectedSellerType}
              />
            }
          />
          <Route
            path="/anomalies"
            element={
              <AnomaliesPage
                today={valToday}
                onChangeToday={setValToday}
                items={items}
              />
            }
          />
          <Route
            path="/reorder"
            element={
              <ReorderPage
                today={today}
                onChangeToday={setToday}
                items={items}
              />
            }
          />
          <Route path="*" element={<Navigate to="/forecast" replace />} />
        </Routes>
      </div>
    </Layout>
  );
}

export default function App() {
  const [today, setToday] = useState('2016-04-25');
  const [valToday, setValToday] = useState('2016-04-24');
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [selectedSellerType, setSelectedSellerType] = useState('All');
  const [items, setItems] = useState([]);
  const [backendStatus, setBackendStatus] = useState('checking');

  const checkHealthAndItems = useCallback(async () => {
    setBackendStatus('checking');
    try {
      await getHealth();
      setBackendStatus('online');
      const res = await getItems();
      if (res && Array.isArray(res.items)) {
        setItems(res.items);
      }
    } catch {
      setBackendStatus('offline');
    }
  }, []);

  useEffect(() => {
    checkHealthAndItems();
  }, [checkHealthAndItems]);

  return (
    <BrowserRouter>
      <DashboardRoutes
        today={today}
        setToday={setToday}
        valToday={valToday}
        setValToday={setValToday}
        selectedCategory={selectedCategory}
        setSelectedCategory={setSelectedCategory}
        selectedSellerType={selectedSellerType}
        setSelectedSellerType={setSelectedSellerType}
        items={items}
        backendStatus={backendStatus}
        checkHealthAndItems={checkHealthAndItems}
      />
    </BrowserRouter>
  );
}
