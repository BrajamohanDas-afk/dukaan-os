/* Dukaan-OS workspace: ledger stats, khata, stock and recent entries.
   Data comes only from /api/ledger; all API strings enter the DOM as text. */

import { createVoiceConsole, fetchWithAuth, promptForPin } from "./voice-console.js";

const LANG_KEY = "dukaan.lang";
const REFRESH_MS = 2500;
const MAX_ENTRIES = 15;
const LOW_STOCK_AT = 3;
const ENTRY_WRITE_TOOLS = new Set(["add_credit_entry", "record_payment", "correct_last_entry"]);
const KIND_LABELS = {
  credit: "Credit sale",
  payment: "Payment",
  cash_sale: "Cash sale",
};
const SVG_NS = "http://www.w3.org/2000/svg";

const inr = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const inrPaise = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const els = {
  lang: document.getElementById("lang"),
  ledgerError: document.getElementById("ledger-error"),
  ledgerErrorText: document.getElementById("ledger-error-text"),
  pinButton: document.getElementById("pin-button"),
  statPending: document.getElementById("stat-pending"),
  statPendingChange: document.getElementById("stat-pending-change"),
  statCustomers: document.getElementById("stat-customers"),
  statCustomersSub: document.getElementById("stat-customers-sub"),
  statEntries: document.getElementById("stat-entries"),
  statEntriesSub: document.getElementById("stat-entries-sub"),
  khataSub: document.getElementById("khata-sub"),
  khataBody: document.getElementById("khata-body"),
  stockSub: document.getElementById("stock-sub"),
  stockBody: document.getElementById("stock-body"),
  entriesBody: document.getElementById("entries-body"),
};

/* --------------------------------------------------------------------------
   Formatting helpers
   -------------------------------------------------------------------------- */

function toNumber(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function toText(value) {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function formatINR(paise) {
  const value = toNumber(paise, 0);
  const abs = Math.abs(value);
  const whole = Math.trunc(abs / 100);
  const cents = Math.round(abs - whole * 100);
  const formatted = cents === 0 ? inr.format(whole) : inrPaise.format(abs / 100);
  return value < 0 ? `₹${formatted} advance` : `₹${formatted}`;
}

function formatSignedINR(paise) {
  const value = toNumber(paise, 0);
  const sign = value > 0 ? "+" : value < 0 ? "−" : "";
  return `${sign}₹${inr.format(Math.round(Math.abs(value) / 100))}`;
}

function formatInteger(value) {
  return inr.format(Math.trunc(toNumber(value, 0)));
}

function formatCount(value, singular, plural) {
  const number = Math.trunc(toNumber(value, 0));
  return `${inr.format(number)} ${number === 1 ? singular : plural}`;
}

function formatQty(value) {
  const number = toNumber(value, 0);
  if (Number.isInteger(number)) return String(number);
  return String(Math.round(number * 100) / 100);
}

function parseServerTime(value) {
  const raw = toText(value).trim();
  if (raw === "") return null;
  let iso = raw;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)) {
    iso = `${raw.replace(" ", "T")}Z`;
  } else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw)) {
    iso = `${raw}Z`;
  }
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function relativeTime(value, now = Date.now()) {
  const date = parseServerTime(value);
  if (!date) return "";
  const diff = now - date.getTime();
  if (diff < 60000) return "just now";
  const minutes = Math.floor(diff / 60000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const options = { month: "short", day: "numeric" };
  if (date.getFullYear() !== new Date(now).getFullYear()) options.year = "numeric";
  return date.toLocaleDateString("en-US", options);
}

function isCorrectionEntry(entry) {
  return Boolean(entry) && entry.reverses_entry_id !== null && entry.reverses_entry_id !== undefined;
}

function entryTypeLabel(entry) {
  if (isCorrectionEntry(entry)) return "Correction";
  const kind = toText(entry && entry.kind);
  if (KIND_LABELS[kind]) return KIND_LABELS[kind];
  if (kind === "") return "Entry";
  return kind.charAt(0).toUpperCase() + kind.slice(1).replace(/_/g, " ");
}

function entryAmountText(entry) {
  const amount = toNumber(entry && entry.amount_paise, 0);
  if (isCorrectionEntry(entry)) {
    if (typeof entry.reversed_amount_paise === "number" && Number.isFinite(entry.reversed_amount_paise)) {
      return formatSignedINR(amount - entry.reversed_amount_paise);
    }
    return formatINR(amount);
  }
  if (entry && entry.kind === "payment") return "—";
  return formatINR(amount);
}

function entryPaidText(entry) {
  if (entry && entry.kind === "payment" && !isCorrectionEntry(entry)) {
    const amount = toNumber(entry.amount_paise, 0);
    return amount > 0 ? formatINR(amount) : "—";
  }
  const paid = toNumber(entry && entry.paid_paise, 0);
  return paid > 0 ? formatINR(paid) : "—";
}

function itemsSummary(entry) {
  const items = entry && Array.isArray(entry.items) ? entry.items : [];
  const parts = [];
  for (const item of items) {
    if (!item || typeof item !== "object") continue;
    const name = toText(item.name).trim();
    if (name === "") continue;
    const qty = formatQty(item.qty);
    const unit = toText(item.unit).trim();
    parts.push(unit === "" ? `${name} ${qty}` : `${name} ${qty} ${unit}`);
  }
  return parts.length > 0 ? `${parts.join(", ")} added` : "";
}

function entryNote(entry) {
  if (!entry || typeof entry !== "object") return "";
  const note = typeof entry.note === "string" ? entry.note.trim() : "";
  if (isCorrectionEntry(entry)) {
    const base = note || itemsSummary(entry);
    if (base !== "") return /corrected/i.test(base) ? base : `${base} (corrected)`;
    const original = toText(entry.reverses_entry_id).trim();
    const was = typeof entry.reversed_amount_paise === "number" && Number.isFinite(entry.reversed_amount_paise)
      ? ` (was ${formatINR(entry.reversed_amount_paise)})`
      : "";
    return original === "" ? "" : `Replaces entry #${original}${was}`;
  }
  return note || itemsSummary(entry);
}

function normalizeSummary(raw, customers, entries) {
  const source = raw && typeof raw === "object" ? raw : {};
  const balances = customers.map((customer) => toNumber(customer && customer.balance_paise, 0));
  const fallbackPending = balances.reduce((sum, balance) => sum + Math.max(0, balance), 0);
  const fallbackPendingCustomers = balances.filter((balance) => balance > 0).length;
  const now = new Date();
  const fallbackEntriesToday = entries.filter((entry) => {
    const date = parseServerTime(entry && entry.created_at);
    return date !== null && date.toDateString() === now.toDateString();
  }).length;
  const hasLastEntryField = Object.prototype.hasOwnProperty.call(source, "last_entry_at");
  const lastEntryAt = hasLastEntryField
    ? typeof source.last_entry_at === "string" && source.last_entry_at.trim() !== ""
      ? source.last_entry_at
      : null
    : entries.length > 0
      ? toText(entries[0].created_at) || null
      : null;
  return {
    pending_paise: toNumber(source.pending_paise, fallbackPending),
    customers_count: toNumber(source.customers_count, customers.length),
    pending_customers_count: toNumber(source.pending_customers_count, fallbackPendingCustomers),
    entries_today: toNumber(source.entries_today, fallbackEntriesToday),
    pending_change_today_paise: toNumber(source.pending_change_today_paise, 0),
    last_entry_at: lastEntryAt || null,
  };
}

/* --------------------------------------------------------------------------
   Safe DOM builders
   -------------------------------------------------------------------------- */

function cell(text, className) {
  const td = document.createElement("td");
  if (className) td.className = className;
  td.textContent = text;
  return td;
}

function emptyRow(colSpan, message) {
  const tr = document.createElement("tr");
  tr.className = "empty-row";
  const td = document.createElement("td");
  td.colSpan = colSpan;
  td.className = "empty-cell";
  td.textContent = message;
  tr.append(td);
  return tr;
}

function setBodyMessage(tbody, colSpan, message) {
  tbody.replaceChildren(emptyRow(colSpan, message));
}

function emptyListItem(message) {
  const item = document.createElement("li");
  item.className = "empty-row";
  item.textContent = message;
  return item;
}

function createAlertIcon(size = 13) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.5");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const shapes = [
    ["path", { d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" }],
    ["path", { d: "M12 9v4" }],
    ["path", { d: "M12 17h.01" }],
  ];
  for (const [tag, attrs] of shapes) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    svg.append(node);
  }
  return svg;
}

function createVoiceMark(isLatest) {
  const mark = document.createElement("span");
  mark.className = isLatest ? "voice-mark is-latest" : "voice-mark";
  mark.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 4; i += 1) mark.append(document.createElement("i"));
  return mark;
}

function buildEntryRow(entry, isLatest) {
  const item = document.createElement("li");
  item.className = "entry-row";
  item.append(createVoiceMark(isLatest));

  const customer = toText(entry && entry.customer).trim() || "—";
  const body = document.createElement("div");
  body.className = "entry-body";

  const title = document.createElement("p");
  title.className = "entry-title";
  const nameEl = document.createElement("span");
  nameEl.className = "entry-customer";
  nameEl.textContent = customer;
  const typeEl = document.createElement("span");
  typeEl.className = "entry-type";
  typeEl.textContent = entryTypeLabel(entry);
  title.append(nameEl, typeEl);
  if (entry && entry.status === "corrected") {
    const tag = document.createElement("span");
    tag.className = "tag-corrected";
    tag.textContent = "Corrected";
    title.append(tag);
  }
  body.append(title);

  const time = relativeTime(entry && entry.created_at);
  const note = entryNote(entry);
  const detail = [note, time].filter(Boolean).join(" · ") || "—";
  const noteEl = document.createElement("p");
  noteEl.className = "entry-note";
  noteEl.textContent = detail;
  body.append(noteEl);

  const money = document.createElement("div");
  money.className = "entry-money";
  const isPayment = Boolean(entry) && entry.kind === "payment" && !isCorrectionEntry(entry);
  const amountText = entryAmountText(entry);
  const paidText = entryPaidText(entry);
  const primary = isPayment ? paidText : amountText;
  const secondary = !isPayment && paidText !== "—" ? `Paid ${paidText}` : "";

  const amountEl = document.createElement("p");
  amountEl.className = "entry-amount";
  amountEl.textContent = primary;
  if (primary === "—") amountEl.classList.add("is-empty");
  money.append(amountEl);
  if (secondary !== "") {
    const paidEl = document.createElement("p");
    paidEl.className = "entry-paid";
    paidEl.textContent = secondary;
    money.append(paidEl);
  }

  item.append(body, money);
  return item;
}

/* --------------------------------------------------------------------------
   Rendering
   -------------------------------------------------------------------------- */

let hasLoaded = false;
let initialFailureShown = false;
let khataSignature = "";
let stockSignature = "";
let entriesSignature = "";
let highlightTimer = 0;

function renderStats(summary) {
  els.statPending.textContent = formatINR(summary.pending_paise);

  const change = summary.pending_change_today_paise;
  els.statPendingChange.textContent = change === 0 ? "No change today" : `${formatSignedINR(change)} today`;

  els.statCustomers.textContent = formatInteger(summary.customers_count);
  els.statCustomersSub.textContent = `${formatInteger(summary.pending_customers_count)} with pending`;

  els.statEntries.textContent = formatInteger(summary.entries_today);
  if (summary.last_entry_at) {
    const last = relativeTime(summary.last_entry_at);
    els.statEntriesSub.textContent = !last ? "No entries yet" : last === "just now" ? "Just now" : `Last ${last}`;
  } else {
    els.statEntriesSub.textContent = "No entries yet";
  }
}

function renderKhata(customers, summary) {
  const signature = `${JSON.stringify(customers)}|${summary.customers_count}`;
  if (signature === khataSignature) return;
  khataSignature = signature;

  els.khataSub.textContent = `${formatCount(summary.customers_count, "customer", "customers")} total`;
  els.khataBody.replaceChildren();

  if (customers.length === 0) {
    els.khataBody.append(emptyRow(3, "No khata yet. Speak a sale to add the first customer."));
    return;
  }

  let maxBalance = 0;
  for (const customer of customers) {
    const balance = toNumber(customer && customer.balance_paise, 0);
    if (balance > maxBalance) maxBalance = balance;
  }

  const fragment = document.createDocumentFragment();
  for (const customer of customers) {
    const name = toText(customer && customer.name).trim() || "—";
    const balance = toNumber(customer && customer.balance_paise, 0);
    const balanceText = balance === 0 ? "₹0" : formatINR(balance);

    const tr = document.createElement("tr");
    const barTd = document.createElement("td");
    barTd.className = "col-bar";
    const bar = document.createElement("span");
    bar.className = "bal-bar";
    bar.setAttribute("aria-hidden", "true");
    if (balance > 0 && maxBalance > 0) {
      const fill = document.createElement("i");
      fill.style.width = `${Math.max(2, Math.round((balance / maxBalance) * 100))}%`;
      bar.append(fill);
      if (balance === maxBalance) bar.classList.add("is-top");
    }
    barTd.append(bar);

    const balanceTd = cell(balanceText, "num cell-balance");
    if (balance === 0) balanceTd.classList.add("is-zero");
    tr.append(cell(name, "cell-customer"), barTd, balanceTd);
    fragment.append(tr);
  }
  els.khataBody.append(fragment);
}

function renderStock(stock) {
  const signature = JSON.stringify(stock);
  if (signature === stockSignature) return;
  stockSignature = signature;

  els.stockSub.textContent = formatCount(stock.length, "item", "items");
  els.stockBody.replaceChildren();

  if (stock.length === 0) {
    els.stockBody.append(emptyRow(4, "No stock items. Add stock by voice."));
    return;
  }

  const fragment = document.createDocumentFragment();
  for (const item of stock) {
    const name = toText(item && item.name).trim() || "—";
    const qty = toNumber(item && item.qty, 0);
    const unit = toText(item && item.unit).trim() || "—";
    const price = toNumber(item && item.price_paise, 0);

    const tr = document.createElement("tr");
    const qtyTd = document.createElement("td");
    qtyTd.className = "num";
    const qtyWrap = document.createElement("span");
    qtyWrap.className = "qty-wrap";
    qtyWrap.append(document.createTextNode(formatQty(qty)));
    if (qty <= LOW_STOCK_AT) {
      const low = document.createElement("span");
      low.className = "stock-low";
      low.append(createAlertIcon(13), document.createTextNode("Low"));
      qtyWrap.append(" ", low);
    }
    qtyTd.append(qtyWrap);

    tr.append(cell(name, "cell-item"), qtyTd, cell(unit, "cell-unit"), cell(formatINR(price), "num cell-price"));
    fragment.append(tr);
  }
  els.stockBody.append(fragment);
}

function renderEntries(entries, highlight) {
  const signature = JSON.stringify(entries);
  if (signature === entriesSignature && !highlight) return;
  entriesSignature = signature;

  els.entriesBody.replaceChildren();
  if (entries.length === 0) {
    els.entriesBody.append(emptyListItem("No entries yet. Hold to speak a sale."));
    return;
  }

  const fragment = document.createDocumentFragment();
  entries.forEach((entry, index) => {
    fragment.append(buildEntryRow(entry, index === 0));
  });
  els.entriesBody.append(fragment);

  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (highlight && !reduceMotion) {
    const firstRow = els.entriesBody.querySelector("li.entry-row");
    if (firstRow) {
      firstRow.classList.add("is-new");
      window.clearTimeout(highlightTimer);
      highlightTimer = window.setTimeout(() => firstRow.classList.remove("is-new"), 1200);
    }
  }
}

function renderLedger(data, highlight) {
  const customers = Array.isArray(data.customers) ? data.customers : [];
  const stock = Array.isArray(data.stock) ? data.stock : [];
  const entries = Array.isArray(data.entries) ? data.entries.slice(0, MAX_ENTRIES) : [];
  const summary = normalizeSummary(data.summary, customers, entries);
  renderStats(summary);
  renderKhata(customers, summary);
  renderStock(stock);
  renderEntries(entries, highlight);
}

function setLedgerError(show, message) {
  if (!els.ledgerError) return;
  if (show) {
    if (message && els.ledgerErrorText) els.ledgerErrorText.textContent = message;
    if (els.ledgerError.hidden) els.ledgerError.hidden = false;
  } else if (!els.ledgerError.hidden) {
    els.ledgerError.hidden = true;
  }
}

function showInitialLoadFailure() {
  if (hasLoaded || initialFailureShown) return;
  initialFailureShown = true;
  els.statPendingChange.textContent = "Unavailable";
  els.statCustomersSub.textContent = "Unavailable";
  els.statEntriesSub.textContent = "Unavailable";
  els.khataSub.textContent = "Unavailable";
  els.stockSub.textContent = "Unavailable";
  setBodyMessage(els.khataBody, 3, "Could not load the khata. Retrying…");
  setBodyMessage(els.stockBody, 4, "Could not load stock. Retrying…");
  els.entriesBody.replaceChildren(emptyListItem("Could not load entries. Retrying…"));
}

/* --------------------------------------------------------------------------
   Ledger fetch and polling
   -------------------------------------------------------------------------- */

let requestSeq = 0;
let refreshing = false;
let pollingPaused = false;

function pausePolling() {
  pollingPaused = true;
  window.clearInterval(refreshTimer);
}

async function refreshLedger(options = {}) {
  const highlight = options.highlight === true;
  const allowPrompt = options.allowPrompt !== false;
  const seq = ++requestSeq;
  refreshing = true;
  try {
    const response = await fetchWithAuth("/api/ledger", {
      cache: "no-store",
      headers: { accept: "application/json" },
      promptOn401: allowPrompt,
    });
    if (response.status === 401) {
      if (seq === requestSeq) {
        pausePolling();
        setLedgerError(true, "Enter the shop PIN to load the khata.");
        if (els.pinButton) els.pinButton.hidden = false;
        showInitialLoadFailure();
      }
      return;
    }
    if (!response.ok) throw new Error(`ledger returned ${response.status}`);
    const data = await response.json();
    if (seq !== requestSeq) return;
    if (!data || typeof data !== "object") throw new Error("ledger payload is not an object");
    hasLoaded = true;
    initialFailureShown = false;
    setLedgerError(false);
    if (els.pinButton) els.pinButton.hidden = true;
    if (pollingPaused) {
      pollingPaused = false;
      startPolling();
    }
    renderLedger(data, highlight);
  } catch (error) {
    if (seq !== requestSeq) return;
    console.error("ledger_refresh_failed", error);
    setLedgerError(true);
    showInitialLoadFailure();
  } finally {
    if (seq === requestSeq) refreshing = false;
  }
}

/* --------------------------------------------------------------------------
   Language preference
   -------------------------------------------------------------------------- */

function initLanguage() {
  const select = els.lang;
  if (!select) return;
  let saved = null;
  try {
    saved = window.localStorage.getItem(LANG_KEY);
  } catch {
    saved = null;
  }
  if (saved && Array.from(select.options).some((option) => option.value === saved)) {
    select.value = saved;
  }
  select.addEventListener("change", () => {
    try {
      window.localStorage.setItem(LANG_KEY, select.value);
    } catch {
      /* storage can be unavailable in private modes */
    }
  });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */

initLanguage();

let refreshTimer = 0;

const voice = createVoiceConsole({
  root: document.getElementById("voice-console"),
  getLanguage: () => (els.lang ? els.lang.value : "auto"),
  onResult: (data) => {
    const toolName = data && data.tool && typeof data.tool.name === "string" ? data.tool.name : "";
    const wroteEntry = ENTRY_WRITE_TOOLS.has(toolName) && data.duplicate !== true;
    void refreshLedger({ highlight: wroteEntry, allowPrompt: false });
  },
});

function startPolling() {
  window.clearInterval(refreshTimer);
  refreshTimer = window.setInterval(() => {
    if (document.hidden) return;
    if (voice.isBusy()) return;
    if (refreshing) return;
    void refreshLedger({ allowPrompt: false });
  }, REFRESH_MS);
}

if (els.pinButton) {
  els.pinButton.addEventListener("click", async () => {
    if (!(await promptForPin())) return;
    els.pinButton.hidden = true;
    pollingPaused = false;
    await refreshLedger({ allowPrompt: false });
    if (!pollingPaused) startPolling();
  });
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !voice.isBusy() && !pollingPaused) void refreshLedger({ allowPrompt: false });
});

window.addEventListener("pagehide", (event) => {
  window.clearInterval(refreshTimer);
  if (!event.persisted) {
    window.clearTimeout(highlightTimer);
    voice.destroy();
  }
});

window.addEventListener("pageshow", (event) => {
  if (!event.persisted || pollingPaused) return;
  startPolling();
  void refreshLedger({ allowPrompt: false });
});

void refreshLedger();
startPolling();
