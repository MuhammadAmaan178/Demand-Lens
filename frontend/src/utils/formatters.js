// Shared formatting and domain helpers for DemandLens

export const VALID_MIN_DATE = '2016-03-28';
export const VALID_MAX_DATE = '2016-04-24';
export const TEST_MIN_DATE = '2016-04-25';
export const TEST_MAX_DATE = '2016-05-21';
export const TEST_END_DATE = '2016-05-22';

export function clampDate(value, minDate, maxDate) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  if (value < minDate) return minDate;
  if (value > maxDate) return maxDate;
  return value;
}

export const CATEGORIES = [
  { id: 'ALL', label: 'All' },
  { id: 'FOODS', label: 'Food' },
  { id: 'HOUSEHOLD', label: 'Household' },
  { id: 'HOBBIES', label: 'Hobbies' },
];

export const SELLER_PILLS = [
  { id: 'All', label: 'All', apiGroup: 'ALL' },
  { id: 'Slow', label: 'Slow', apiGroup: 'Slow Sellers' },
  { id: 'Medium', label: 'Medium', apiGroup: 'Medium Sellers' },
  { id: 'Fast', label: 'Fast', apiGroup: 'Fast Sellers' },
];

// Dataset-derived average sell prices ($/unit) per category & seller group
const AVG_SELL_PRICES = {
  ALL: {
    ALL: 4.49,
    'Fast Sellers': 1.68,
    'Medium Sellers': 3.52,
    'Slow Sellers': 5.13,
    Fast: 1.68,
    Medium: 3.52,
    Slow: 5.13,
    All: 4.49,
  },
  FOODS: {
    ALL: 3.35,
    'Fast Sellers': 1.85,
    'Medium Sellers': 2.86,
    'Slow Sellers': 3.91,
    Fast: 1.85,
    Medium: 2.86,
    Slow: 3.91,
    All: 3.35,
  },
  HOBBIES: {
    ALL: 5.57,
    'Fast Sellers': 0.57,
    'Medium Sellers': 5.76,
    'Slow Sellers': 5.61,
    Fast: 0.57,
    Medium: 5.76,
    Slow: 5.61,
    All: 5.57,
  },
  HOUSEHOLD: {
    ALL: 5.48,
    'Fast Sellers': 4.10,
    'Medium Sellers': 4.10,
    'Slow Sellers': 6.01,
    Fast: 4.10,
    Medium: 4.10,
    Slow: 6.01,
    All: 5.48,
  },
};

export function getEffectivePrice(category, sellerType) {
  const cat = (category || 'ALL').toUpperCase();
  const catPrices = AVG_SELL_PRICES[cat] || AVG_SELL_PRICES.ALL;
  return (
    catPrices[sellerType] ||
    catPrices[`${sellerType} Sellers`] ||
    catPrices.ALL ||
    4.49
  );
}

export function formatDollars(units, price) {
  if (units == null || Number.isNaN(Number(units))) return '—';
  const dollars = Number(units) * price;
  return (
    '$' +
    dollars.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

export function formatUnits(units) {
  if (units == null || Number.isNaN(Number(units))) return '—';
  return (
    Number(units).toLocaleString(undefined, { maximumFractionDigits: 2 }) +
    ' units'
  );
}

export function formatDateDisplay(dateStr) {
  if (!dateStr) return '—';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const day = parseInt(parts[2], 10);
  const mIdx = parseInt(parts[1], 10) - 1;
  return `${day} ${months[mIdx]} ${parts[0]}`;
}

export function formatShortDate(dateStr) {
  if (!dateStr) return '';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  const mIdx = parseInt(parts[1], 10) - 1;
  return `${months[mIdx]} ${parseInt(parts[2], 10)}`;
}
