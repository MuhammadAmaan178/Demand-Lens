// Centralized API client for DemandLens Flask Backend

export const API_BASE_URL =
  (typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_API_BASE_URL) ||
  'http://localhost:5000/api';

async function apiRequest(endpoint, options = {}) {
  const url = `${API_BASE_URL}${endpoint}`;
  const method = (options.method || 'GET').toUpperCase();
  const headers = {
    Accept: 'application/json',
    ...(method !== 'GET' && method !== 'HEAD'
      ? { 'Content-Type': 'application/json' }
      : {}),
    ...options.headers,
  };

  try {
    const response = await fetch(url, { ...options, method, headers });
    if (!response.ok) {
      let message = `Request failed (${response.status} ${response.statusText})`;
      try {
        const body = await response.json();
        if (body && body.error) {
          message = body.error;
        }
      } catch {
        // Ignore non-JSON error body
      }
      const err = new Error(message);
      err.status = response.status;
      throw err;
    }
    return await response.json();
  } catch (err) {
    if (
      err.name === 'TypeError' &&
      (err.message.includes('fetch') || err.message.includes('NetworkError'))
    ) {
      // Check if /health is actually reachable to avoid misleading "offline" message on CORS/route errors
      let backendReachable = false;
      if (endpoint !== '/health') {
        try {
          const healthRes = await fetch(`${API_BASE_URL}/health`, { method: 'GET' });
          backendReachable = healthRes.ok;
        } catch {
          backendReachable = false;
        }
      }
      const msg = backendReachable
        ? `Request to ${endpoint} failed (CORS or route error on backend). Check Flask logs for details.`
        : `Unable to reach the DemandLens backend at ${API_BASE_URL}. Please ensure the Flask server is running.`;
      const netErr = new Error(msg);
      netErr.isNetworkError = !backendReachable;
      throw netErr;
    }
    throw err;
  }
}

export function getHealth() {
  return apiRequest('/health', { method: 'GET' });
}

export function getItems() {
  return apiRequest('/items', { method: 'GET' });
}

export function getForecast(itemId, today) {
  if (!itemId || !today) {
    return Promise.reject(new Error('item_id and today are required.'));
  }
  const q = new URLSearchParams({ item_id: itemId, today }).toString();
  return apiRequest(`/forecast?${q}`, { method: 'GET' });
}

export function getForecastCategory(category = 'ALL', group = 'ALL') {
  const q = new URLSearchParams({ category, group }).toString();
  return apiRequest(`/forecast/category?${q}`, { method: 'GET' });
}

export function getForecastTest(category = 'ALL', group = 'ALL', today = '2016-04-25') {
  const q = new URLSearchParams({ category, group, today }).toString();
  return apiRequest(`/forecast/test?${q}`, { method: 'GET' });
}

export function getForecastLastMonth(itemId) {
  if (!itemId) {
    return Promise.reject(new Error('item_id is required.'));
  }
  const q = new URLSearchParams({ item_id: itemId }).toString();
  return apiRequest(`/forecast/last-month?${q}`, { method: 'GET' });
}

export function getAnomalies(today, { itemId = '', group = '', direction = '', reason = '', limit = 500 } = {}) {
  if (!today) {
    return Promise.reject(new Error('today is required.'));
  }
  const params = { today, limit: String(limit) };
  if (itemId) params.item_id = itemId;
  if (group) params.group = group;
  if (direction) params.direction = direction;
  if (reason) params.reason = reason;
  const q = new URLSearchParams(params).toString();
  return apiRequest(`/anomalies?${q}`, { method: 'GET' });
}

export function getAnomalyThresholds() {
  return apiRequest('/anomaly-thresholds', { method: 'GET' });
}

export function getReorderAdvice(payload) {
  return apiRequest('/reorder', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}
