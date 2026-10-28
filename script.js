// Price of 1 DOT in each currency. Replaced by live Binance prices once they load;
// these fallback values (Oct 2026) are only used if Binance can't be reached.
const exchangeRates = {
  USD: 1.09,
  EUR: 0.97,
  BRL: 8.2,
  DOT: 1
};

// Binance's public market-data API: read-only, no API key or account needed.
// data-api.binance.vision serves market data only and also works where api.binance.com is region-blocked.
const RATE_ENDPOINTS = [
  'https://data-api.binance.vision/api/v3/ticker/price',
  'https://api.binance.com/api/v3/ticker/price'
];
const RATE_SYMBOLS = {
  USD: 'DOTUSDT', // USDT is a dollar stablecoin, close enough to USD for an estimate
  EUR: 'DOTEUR',
  BRL: 'DOTBRL'
};
const RATE_REFRESH_INTERVAL = 60000;
const RATE_REQUEST_TIMEOUT = 5000;

let ratesUpdatedAt = null; // null means we're still on the fallback values

const gasPrices = {
  low: 0.01,
  medium: 0.05,
  high: 0.1
};

const STAGE_WIDTH = 766;
const STAGE_HEIGHT = 848;
const HISTORY_LIFETIME = 40000; // history is torn off after 40 seconds of inactivity

const stage = document.getElementById('stage');
const stageWrap = document.querySelector('.stage-wrap');
const form = document.getElementById('gas-form');
const transactionInput = document.getElementById('transaction-value');
const display = document.getElementById('display');
const currencySelector = document.getElementById('currency-selector');
const complexitySelector = document.getElementById('complexity');
const calculateButton = document.getElementById('calculate');
const resultDiv = document.getElementById('result');
const transactionHistoryDiv = document.getElementById('transaction-history');
const carriage = document.getElementById('carriage');
const rod = document.querySelector('.rod');
const rateStatus = document.getElementById('rate-status');
const rateStatusText = document.getElementById('rate-status-text');

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let clearHistoryTimeout;
let isPrinting = false;
let stageScale = 1;

/* ---------- Layout: scale the Figma frame to fit the window ---------- */

function fitStage() {
  const availableWidth = window.innerWidth - 32;
  const availableHeight = window.innerHeight - 32;
  stageScale = Math.min(1, availableWidth / STAGE_WIDTH, availableHeight / STAGE_HEIGHT);
  stageScale = Math.max(stageScale, 0.4);
  stage.style.transform = `scale(${stageScale})`;
  stageWrap.style.width = `${STAGE_WIDTH * stageScale}px`;
  stageWrap.style.height = `${STAGE_HEIGHT * stageScale}px`;
}

/* ---------- Formatting ---------- */

function formatCurrency(value, currency) {
  switch (currency) {
      case 'USD': return `$${value.toFixed(2)}`;
      case 'EUR': return `€${value.toFixed(2)}`;
      case 'BRL': return `R$${value.toFixed(2)}`;
      default: return `${value.toFixed(2)} DOT`;
  }
}

function complexityLabel(complexity) {
  return complexity.charAt(0).toUpperCase() + complexity.slice(1);
}

/* ---------- Live exchange rates ---------- */

async function fetchFromEndpoint(endpoint) {
  const url = `${endpoint}?symbols=${encodeURIComponent(JSON.stringify(Object.values(RATE_SYMBOLS)))}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), RATE_REQUEST_TIMEOUT);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const tickers = await response.json();

    // Only accept what we expect: a known symbol with a positive, finite price
    const rates = {};
    for (const [currency, symbol] of Object.entries(RATE_SYMBOLS)) {
      const ticker = Array.isArray(tickers) && tickers.find(entry => entry && entry.symbol === symbol);
      const price = ticker ? Number(ticker.price) : NaN;
      if (!Number.isFinite(price) || price <= 0) throw new Error(`Bad price for ${symbol}`);
      rates[currency] = price;
    }
    return rates;
  } finally {
    clearTimeout(timeout);
  }
}

async function refreshRates() {
  for (const endpoint of RATE_ENDPOINTS) {
    try {
      Object.assign(exchangeRates, await fetchFromEndpoint(endpoint));
      ratesUpdatedAt = new Date();
      updateRateStatus();
      return;
    } catch (error) {
      console.warn(`Could not load DOT prices from ${endpoint}:`, error);
    }
  }
  // Every endpoint failed: keep the last known (or fallback) rates
  updateRateStatus();
}

function updateRateStatus() {
  const selectedCurrency = selectedValue(currencySelector);
  const shownCurrency = selectedCurrency === 'DOT' ? 'USD' : selectedCurrency;
  const rate = `1 DOT = ${formatCurrency(exchangeRates[shownCurrency], shownCurrency)}`;

  if (ratesUpdatedAt) {
    const time = ratesUpdatedAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    rateStatusText.textContent = `${rate} · live, ${time}`;
    rateStatus.classList.add('is-live');
  } else {
    rateStatusText.textContent = `${rate} · offline estimate`;
    rateStatus.classList.remove('is-live');
  }
}

/* ---------- Switches ---------- */

function selectedValue(fieldset) {
  return fieldset.querySelector('input:checked').value;
}

// Slides the switch thumb to the centre of the checked option's label
function updateSwitch(fieldset) {
  const thumb = fieldset.querySelector('.switch__thumb');
  const label = fieldset.querySelector('input:checked').parentElement;
  const vertical = fieldset.classList.contains('switch--vertical');
  const pos = vertical
      ? label.offsetTop + label.offsetHeight / 2 - thumb.offsetHeight / 2
      : label.offsetLeft + label.offsetWidth / 2 - thumb.offsetWidth / 2;
  thumb.style.setProperty('--pos', `${pos}px`);
}

// Clicking the track picks the nearest option
function handleTrackClick(fieldset, event) {
  const vertical = fieldset.classList.contains('switch--vertical');
  const labels = [...fieldset.querySelectorAll('.switch__options label')];
  const point = vertical ? event.clientY : event.clientX;
  let nearest = labels[0];
  let nearestDistance = Infinity;
  labels.forEach(label => {
    const rect = label.getBoundingClientRect();
    const centre = vertical ? rect.top + rect.height / 2 : rect.left + rect.width / 2;
    const distance = Math.abs(centre - point);
    if (distance < nearestDistance) {
      nearest = label;
      nearestDistance = distance;
    }
  });
  nearest.querySelector('input').checked = true;
  updateSwitch(fieldset);
  updateRateStatus();
}

[currencySelector, complexitySelector].forEach(fieldset => {
  fieldset.addEventListener('change', () => {
    updateSwitch(fieldset);
    updateRateStatus();
  });
  fieldset.querySelector('.switch__track').addEventListener('click', event => handleTrackClick(fieldset, event));
});

/* ---------- Value entry: keypad + physical keyboard ---------- */

function sanitizeValue(value) {
  let cleaned = value.replace(/\./g, ',').replace(/[^\d,]/g, '');
  const firstComma = cleaned.indexOf(',');
  if (firstComma !== -1) {
    cleaned = cleaned.slice(0, firstComma + 1) + cleaned.slice(firstComma + 1).replace(/,/g, '');
  }
  return cleaned.slice(0, 12);
}

function parseValue(value) {
  return parseFloat(value.replace(',', '.'));
}

function clearError() {
  resultDiv.textContent = '';
  display.classList.remove('is-invalid');
}

function showError(message) {
  resultDiv.textContent = message;
  display.classList.remove('is-invalid');
  void display.offsetWidth; // restart the shake animation
  display.classList.add('is-invalid');
}

function pressKey(key) {
  if (key === 'Backspace') {
    transactionInput.value = transactionInput.value.slice(0, -1);
  } else {
    transactionInput.value = sanitizeValue(transactionInput.value + key);
  }
  validateLive();
}

function flashKey(key) {
  const button = document.querySelector(`.key[data-key="${CSS.escape(key)}"]`);
  if (!button) return;
  button.classList.add('is-pressed');
  setTimeout(() => button.classList.remove('is-pressed'), 110);
}

function validateLive() {
  if (transactionInput.value !== '' && parseValue(transactionInput.value) <= 0) {
    showError('Please enter a value greater than 0.');
  } else {
    clearError();
  }
}

document.getElementById('keypad').addEventListener('click', event => {
  const button = event.target.closest('.key');
  if (!button) return;
  pressKey(button.dataset.key);
});

transactionInput.addEventListener('input', () => {
  transactionInput.value = sanitizeValue(transactionInput.value);
  validateLive();
});

document.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  const key = event.key === '.' ? ',' : event.key;
  if (!/^[\d,]$/.test(key) && key !== 'Backspace') return;

  flashKey(key);
  // When the display is focused the browser types into it itself
  if (document.activeElement === transactionInput) return;
  if (event.target.closest('input, textarea')) return;
  event.preventDefault();
  pressKey(key);
});

/* ---------- Typewriter printing ---------- */

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function moveCarriageTo(caret, returning = false) {
  const caretX = (caret.getBoundingClientRect().left - rod.getBoundingClientRect().left) / stageScale;
  carriage.classList.toggle('is-returning', returning);
  // The post sits just right of the typing point, so it never covers the letter just struck
  carriage.style.setProperty('--x', `${caretX - carriage.offsetWidth / 2 + 8}px`);
}

function newLine(className) {
  const line = document.createElement('p');
  line.className = className ? `line ${className}` : 'line';
  const caret = document.createElement('span');
  caret.className = 'caret';
  line.appendChild(caret);
  transactionHistoryDiv.appendChild(line);
  return { line, caret };
}

async function typeLine(text, className) {
  const { line, caret } = newLine(className);
  moveCarriageTo(caret, true);
  if (!reduceMotion) await sleep(text ? 380 : 140);

  for (const character of text) {
    const span = document.createElement('span');
    span.className = 'char';
    span.textContent = character;
    // A little uneven ink, like a real typebar strike
    span.style.opacity = (0.8 + Math.random() * 0.2).toFixed(2);
    span.style.transform = `translateY(${(Math.random() - 0.5).toFixed(2)}px)`;
    line.insertBefore(span, caret);
    moveCarriageTo(caret);
    if (!reduceMotion) await sleep(character === ' ' ? 30 : 22 + Math.random() * 30);
  }
  if (!reduceMotion) await sleep(90);
}

async function printEntry(lines) {
  isPrinting = true;
  calculateButton.disabled = true;

  for (const { text, className } of lines) {
    await typeLine(text, className);
  }

  isPrinting = false;
  calculateButton.disabled = false;
}

function clearTransactionHistory() {
  if (isPrinting) {
    clearHistoryTimeout = setTimeout(clearTransactionHistory, 1000);
    return;
  }
  transactionHistoryDiv.classList.add('is-tearing');
  setTimeout(() => {
    transactionHistoryDiv.querySelectorAll('.line:not(.line--title)').forEach(line => line.remove());
    transactionHistoryDiv.classList.remove('is-tearing');
    restCarriage();
  }, reduceMotion ? 0 : 600);
}

function restCarriage() {
  const lastLine = transactionHistoryDiv.lastElementChild;
  const caret = lastLine.querySelector('.caret') || lastLine.appendChild(Object.assign(document.createElement('span'), { className: 'caret' }));
  moveCarriageTo(caret, true);
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (isPrinting) return;

  const transactionValue = parseValue(transactionInput.value);
  const selectedCurrency = selectedValue(currencySelector);
  const complexity = selectedValue(complexitySelector);

  if (isNaN(transactionValue) || transactionValue <= 0) {
      showError('Please enter a valid transaction value greater than 0.');
      return;
  }
  clearError();

  const transactionValueInDOT = transactionValue / exchangeRates[selectedCurrency];
  const gasCostInDOT = transactionValueInDOT * gasPrices[complexity];
  const gasCostInSelectedCurrency = gasCostInDOT * exchangeRates[selectedCurrency];

  // Show the DOT equivalent alongside fiat costs; tiny amounts get more decimals so they don't print as 0.00
  let gasCostLine = `Gas Cost: ${formatCurrency(gasCostInSelectedCurrency, selectedCurrency)}`;
  if (selectedCurrency !== 'DOT') {
    gasCostLine += ` (${gasCostInDOT.toFixed(gasCostInDOT < 0.01 ? 4 : 2)} DOT)`;
  }

  printEntry([
    { text: '' }, // blank line separates each transaction
    { text: `Transaction Value: ${formatCurrency(transactionValue, selectedCurrency)}` },
    { text: `Complexity: ${complexityLabel(complexity)}` },
    { text: gasCostLine, className: 'line--strong' }
  ]);

  // Clear the previous timeout and start a new one
  clearTimeout(clearHistoryTimeout);
  clearHistoryTimeout = setTimeout(clearTransactionHistory, HISTORY_LIFETIME);
});

/* ---------- Init ---------- */

function init() {
  fitStage();
  updateSwitch(currencySelector);
  updateSwitch(complexitySelector);
  restCarriage();
}

window.addEventListener('resize', fitStage);

document.fonts.ready.then(init);
init();

updateRateStatus();
refreshRates();
setInterval(() => {
  // No need to poll Binance while the tab is in the background
  if (!document.hidden) refreshRates();
}, RATE_REFRESH_INTERVAL);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshRates();
});
