import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownUp, Check, Copy, LayoutGrid, List, RefreshCw, Search } from "lucide-react";
import type { SwapTarget } from "./SwapPanel";
import { SUPPORTED_QUOTES } from "./LaunchConfigPanel";
import { quoteLogo } from "./quoteLogos";

// Markets table (Montra-style), all data live from the Montra API:
// /api/tokens?sort|stage|route|quote|search&page&limit, /candles for
// sparklines, per-token /trades merged for the live feed (no global
// trades endpoint exists). Nothing is invented.
const API = "https://api.montramarkets.xyz/api";
const PAGE_SIZE = 25;

type ApiToken = {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  quote?: { symbol?: string; address?: string; decimals?: number; usd?: number };
  marketCapUsd?: number;
  volume24hUsd?: number;
  volume1hUsd?: number;
  traders1h?: number;
  holders?: number;
  change24hPct?: number | null;
  launchedAt?: number;
  totalFeePips?: number;
  recipientKind?: string;
  graduation?: { stage?: string; progressBps?: number };
};
type LiveTrade = {
  id: number; t: number; isBuy: boolean; tokenSymbol: string;
  tokenAddress: string; quoteAmount?: string; quoteDecimals: number; quoteUsd?: number;
};

type Tab = "top" | "new" | "graduating" | "graduated" | "holders";
const TABS: { id: Tab; label: string }[] = [
  { id: "top", label: "Top" },
  { id: "new", label: "New" },
  { id: "graduating", label: "About to graduate" },
  { id: "graduated", label: "Graduated" },
  { id: "holders", label: "Pays holders" }
];
const CHIP_SYMBOLS = ["HYPE", "KNTQ", "USDC", "MONTRA", "BLOB"];

const short = (addr: string) => `${addr.slice(0, 6)}…${addr.slice(-4)}`;
const usd = (n?: number | null) =>
  n === undefined || n === null || !Number.isFinite(n)
    ? "—"
    : n >= 1_000_000
      ? `$${(n / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}M`
      : n >= 1000
        ? `$${(n / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}K`
        : `$${n.toLocaleString("en-US", { maximumFractionDigits: n < 10 ? 2 : 0 })}`;
const ago = (ts?: number) => {
  if (!ts) return "";
  const sec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
};
const feeNote = (t: ApiToken) => {
  const pct = t.totalFeePips !== undefined ? `${(t.totalFeePips / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}% fee` : "";
  const route =
    t.recipientKind === "holders" ? "to holders"
    : t.recipientKind === "splitter" ? "split"
    : t.recipientKind ? "to a wallet" : "";
  return [pct, route].filter(Boolean).join(" ");
};

function Sparkline({ points, up }: { points?: number[]; up: boolean }) {
  if (!points || points.length < 2) return <span className="markets-spark-empty">—</span>;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;
  const coords = points
    .map((p, i) => `${(i / (points.length - 1)) * 72},${22 - ((p - min) / range) * 20}`)
    .join(" ");
  return (
    <svg className="markets-spark" viewBox="0 0 72 24" aria-hidden="true">
      <polyline points={coords} fill="none" stroke={up ? "#17d9ae" : "#ff6e6e"} strokeWidth="1.6" />
    </svg>
  );
}

export default function ExploreTokens({ onSwap }: { onSwap?: (target: SwapTarget) => void }) {
  const [tab, setTab] = useState<Tab>("top");
  const [view, setView] = useState<"table" | "grid">("table");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [quoteFilter, setQuoteFilter] = useState<string>("");
  const [sort, setSort] = useState<"volume" | "mcap" | "new">("volume");
  const [route, setRoute] = useState<string>("");
  const [page, setPage] = useState(1);
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [chipCounts, setChipCounts] = useState<Record<string, number>>({});
  const [sparks, setSparks] = useState<Record<string, number[]>>({});
  const [moving, setMoving] = useState<ApiToken[]>([]);
  const [liveTrades, setLiveTrades] = useState<LiveTrade[]>([]);
  const sparkCache = useRef<Record<string, number[]>>({});

  useEffect(() => {
    const id = window.setTimeout(() => setDebouncedSearch(search.trim()), 400);
    return () => window.clearTimeout(id);
  }, [search]);
  useEffect(() => { setPage(1); }, [tab, debouncedSearch, quoteFilter, sort, route]);

  const query = useMemo(() => {
    const params = new URLSearchParams({ limit: String(PAGE_SIZE), page: String(page) });
    if (tab === "graduating") { params.set("stage", "graduating"); params.set("sort", "progress"); }
    else if (tab === "graduated") { params.set("stage", "graduated"); params.set("sort", sort); }
    else if (tab === "holders") { params.set("route", "holders"); params.set("sort", sort); }
    else if (tab === "new") params.set("sort", "new");
    else params.set("sort", sort);
    if (tab !== "holders" && route) params.set("route", route);
    if (quoteFilter) params.set("quote", quoteFilter);
    if (debouncedSearch) params.set("search", debouncedSearch);
    return params.toString();
  }, [tab, page, sort, route, quoteFilter, debouncedSearch]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError("");
      try {
        let data: { tokens?: ApiToken[]; total?: number } | null = null;
        let lastError = "";
        for (let attempt = 0; attempt < 3 && !data; attempt++) {
          try {
            const res = await fetch(`${API}/tokens?${query}`);
            if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
            data = await res.json();
          } catch (err) {
            lastError = err instanceof Error ? err.message : "Network error.";
            if (attempt < 2) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          }
        }
        if (!data) throw new Error(lastError || "Could not load markets.");
        if (!cancelled) {
          setTokens(Array.isArray(data.tokens) ? data.tokens : []);
          setTotal(typeof data.total === "number" ? data.total : null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load markets.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [query, reloadTick]);

  // Market counts for the pair chips (real totals per quote).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const counts: Record<string, number> = {};
      await Promise.all(
        CHIP_SYMBOLS.map(async (symbol) => {
          const q = SUPPORTED_QUOTES.find((x) => x.symbol === symbol);
          if (!q) return;
          try {
            const res = await fetch(`${API}/tokens?limit=1&quote=${q.address}`);
            if (res.ok) {
              const d = await res.json();
              if (typeof d.total === "number") counts[symbol] = d.total;
            }
          } catch { /* chip just shows no count */ }
        })
      );
      if (!cancelled) setChipCounts(counts);
    })();
    return () => { cancelled = true; };
  }, []);

  // Sparklines from 1h candles for visible rows (cached per token).
  useEffect(() => {
    let cancelled = false;
    const missing = tokens.filter((t) => !sparkCache.current[t.address]);
    if (missing.length === 0) { setSparks({ ...sparkCache.current }); return; }
    (async () => {
      await Promise.all(
        missing.map(async (t) => {
          try {
            const res = await fetch(`${API}/tokens/${t.address.toLowerCase()}/candles?interval=1h&limit=24`);
            if (!res.ok) return;
            const d = await res.json();
            const closes = (Array.isArray(d.candles) ? d.candles : [])
              .map((c: { close?: string }) => Number(c.close))
              .filter((n: number) => Number.isFinite(n) && n > 0);
            if (closes.length >= 2) sparkCache.current[t.address] = closes;
          } catch { /* no sparkline for this row */ }
        })
      );
      if (!cancelled) setSparks({ ...sparkCache.current });
    })();
    return () => { cancelled = true; };
  }, [tokens]);

  // Sidebar: Moving now (top by volume, refreshed every 60s) + Live trades
  // merged from those tokens' feeds, auto-polled every 6s. New trades are
  // prepended with a highlight; relative times tick every second locally.
  // Pauses while the tab is hidden, resumes instantly on return.
  const [newTradeKeys, setNewTradeKeys] = useState<Set<string>>(new Set());
  const [, setNowTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let top: ApiToken[] = [];
    let topAt = 0;
    let inFlight: AbortController | null = null;
    const seen = new Set<string>();
    const load = async () => {
      if (document.hidden || inFlight) return;
      const ctrl = new AbortController();
      inFlight = ctrl;
      try {
        if (top.length === 0 || Date.now() - topAt > 60_000) {
          const res = await fetch(`${API}/tokens?sort=volume&limit=5`, { signal: ctrl.signal });
          if (!res.ok) return;
          const d = await res.json();
          top = (Array.isArray(d.tokens) ? d.tokens : []) as ApiToken[];
          topAt = Date.now();
          if (!cancelled) setMoving(top);
        }
        const feeds = await Promise.all(
          top.map(async (t) => {
            try {
              const r = await fetch(`${API}/tokens/${t.address.toLowerCase()}/trades?limit=3`, { signal: ctrl.signal });
              if (!r.ok) return [];
              const td = await r.json();
              return (Array.isArray(td.trades) ? td.trades : []).map(
                (x: { id: number; t: number; isBuy: boolean; quoteAmount?: string }): LiveTrade => ({
                  id: x.id, t: x.t, isBuy: x.isBuy, tokenSymbol: t.symbol,
                  tokenAddress: t.address, quoteAmount: x.quoteAmount,
                  quoteDecimals: t.quote?.decimals ?? 18, quoteUsd: t.quote?.usd
                })
              );
            } catch { return []; }
          })
        );
        if (cancelled) return;
        const fresh = feeds.flat().filter((x) => !seen.has(`${x.tokenAddress}-${x.id}`));
        if (fresh.length === 0) return;
        const firstLoad = seen.size === 0;
        fresh.forEach((x) => seen.add(`${x.tokenAddress}-${x.id}`));
        if (!firstLoad) {
          setNewTradeKeys(new Set(fresh.map((x) => `${x.tokenAddress}-${x.id}`)));
          window.setTimeout(() => { if (!cancelled) setNewTradeKeys(new Set()); }, 2500);
        }
        setLiveTrades((prev) =>
          [...fresh, ...prev].sort((a, b) => b.t - a.t).slice(0, 12)
        );
      } catch { /* sidebar keeps last data */ } finally {
        if (inFlight === ctrl) inFlight = null;
      }
    };
    load();
    const poll = window.setInterval(load, 6000);
    const tick = window.setInterval(() => { if (!document.hidden) setNowTick((x) => x + 1); }, 1000);
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
      inFlight?.abort();
    };
  }, []);

  const copy = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(addr);
      window.setTimeout(() => setCopied(""), 1600);
    } catch { /* clipboard unavailable */ }
  };
  const openToken = (e: React.MouseEvent, address: string) => {
    if (!(e.target as HTMLElement).closest("button, a, select, input")) {
      window.location.hash = `token/${address}`;
    }
  };
  const swapBtn = (t: ApiToken) => (
    <button
      className="swap-card-button"
      onClick={() => onSwap?.({
        address: t.address, symbol: t.symbol, name: t.name, logo: t.imageUrl,
        quoteSymbol: t.quote?.symbol, quoteAddress: t.quote?.address
      })}
    >
      <ArrowDownUp size={13} /> Swap
    </button>
  );
  const avatar = (t: ApiToken) => (
    <div className="launch-avatar markets-avatar">
      {t.imageUrl
        ? <img src={t.imageUrl} alt={t.symbol} loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />
        : Array.from(t.symbol || "?")[0]}
    </div>
  );
  const changeCell = (t: ApiToken) => {
    const c = typeof t.change24hPct === "number" && Number.isFinite(t.change24hPct) ? t.change24hPct : null;
    return (
      <span className="markets-change">
        <Sparkline points={sparks[t.address]} up={(c ?? 0) >= 0} />
        <b className={c === null ? undefined : c >= 0 ? "detail-up" : "detail-down"}>
          {c === null ? "—" : `${c >= 0 ? "+" : ""}${c.toFixed(1)}%`}
        </b>
      </span>
    );
  };
  const gradCell = (t: ApiToken) => {
    const bps = t.graduation?.progressBps;
    if (typeof bps !== "number") return "—";
    const pct = Math.min(100, bps / 100);
    return (
      <span className="markets-grad">
        <span className="markets-grad-bar"><span style={{ width: `${pct}%` }} /></span>
        <b>{pct.toLocaleString("en-US", { maximumFractionDigits: 0 })}%</b>
      </span>
    );
  };

  return (
    <section className="explore-section" id="explore">
      <div className="markets-head">
        <h2>Markets</h2>
        <label className="markets-search">
          <Search size={15} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search markets"
            aria-label="Search markets"
          />
        </label>
        <div className="markets-view-toggle" role="group" aria-label="View">
          <button className={view === "table" ? "active" : ""} onClick={() => setView("table")} aria-label="Table view">
            <List size={15} />
          </button>
          <button className={view === "grid" ? "active" : ""} onClick={() => setView("grid")} aria-label="Grid view">
            <LayoutGrid size={15} />
          </button>
        </div>
      </div>

      <div className="markets-layout">
        <div className="markets-main">
          <div className="explore-tabs" role="tablist" aria-label="Market lists">
            {TABS.map((t) => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={tab === t.id ? "explore-tab active" : "explore-tab"}
                onClick={() => setTab(t.id)}
              >
                {t.label}
              </button>
            ))}
            <button className="explore-refresh" onClick={() => setReloadTick((n) => n + 1)} aria-label="Refresh markets">
              <RefreshCw size={15} className={loading ? "spin" : ""} />
            </button>
          </div>

          <div className="markets-chips" aria-label="Pair filter">
            <button className={!quoteFilter ? "markets-chip active" : "markets-chip"} onClick={() => setQuoteFilter("")}>
              All pairs
            </button>
            {CHIP_SYMBOLS.map((symbol) => {
              const q = SUPPORTED_QUOTES.find((x) => x.symbol === symbol);
              if (!q) return null;
              return (
                <button
                  key={symbol}
                  className={quoteFilter === q.address ? "markets-chip active" : "markets-chip"}
                  onClick={() => setQuoteFilter(quoteFilter === q.address ? "" : q.address)}
                >
                  {quoteLogo(q.address) && <img className="quote-logo" src={quoteLogo(q.address)} alt="" />}
                  {symbol}
                  {chipCounts[symbol] !== undefined && <span>{chipCounts[symbol].toLocaleString("en-US")}</span>}
                </button>
              );
            })}
            <select
              className="markets-select"
              aria-label="More pairs"
              value={CHIP_SYMBOLS.some((s) => SUPPORTED_QUOTES.find((x) => x.symbol === s)?.address === quoteFilter) ? "" : quoteFilter}
              onChange={(e) => setQuoteFilter(e.target.value)}
            >
              <option value="">More pairs…</option>
              {SUPPORTED_QUOTES.filter((q) => !CHIP_SYMBOLS.includes(q.symbol)).map((q) => (
                <option key={q.address} value={q.address}>{q.symbol} · {q.category}</option>
              ))}
            </select>
          </div>

          <div className="markets-toolbar">
            <span className="markets-count">
              {total !== null ? `${total.toLocaleString("en-US")} markets` : "Loading markets…"}
            </span>
            <label>
              Sort
              <select className="markets-select" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort markets">
                <option value="volume">Volume</option>
                <option value="mcap">Market cap</option>
                <option value="new">Newest</option>
              </select>
            </label>
            <label>
              Fee route
              <select className="markets-select" value={route} onChange={(e) => setRoute(e.target.value)} aria-label="Fee route filter">
                <option value="">Any fee route</option>
                <option value="creator">Creator</option>
                <option value="holders">Pays holders</option>
                <option value="splitter">Split</option>
                <option value="wallet">Wallet</option>
              </select>
            </label>
          </div>

          {loading && tokens.length === 0 ? (
            <div className="markets-skeleton" aria-label="Loading markets">
              {[0, 1, 2, 3, 4, 5].map((i) => <span className="skeleton skeleton-line wide" key={i} />)}
            </div>
          ) : error ? (
            <div className="launches-empty">
              <h3>Could not load markets.</h3>
              <p>{error} The Montra API may be busy — try again in a moment.</p>
              <button className="primary-button" onClick={() => setReloadTick((n) => n + 1)}>Try again</button>
            </div>
          ) : tokens.length === 0 ? (
            <div className="launches-empty">
              <h3>No markets match.</h3>
              <p>Try a different search, pair, or fee route.</p>
            </div>
          ) : view === "grid" ? (
            <div className="launches-grid">
              {tokens.map((t) => (
                <article className="launch-card clickable" key={t.address} onClick={(e) => openToken(e, t.address)}>
                  <div className="launch-card-top">
                    {avatar(t)}
                    <div className="launch-card-title">
                      <strong>{t.name || "Unnamed token"}</strong>
                      <span>${t.symbol} · pair {quoteLogo(t.quote?.address) ? <img className="quote-logo" src={quoteLogo(t.quote?.address)} alt="" /> : null}{t.quote?.symbol ?? "HYPE"}</span>
                    </div>
                    {typeof t.change24hPct === "number" && Number.isFinite(t.change24hPct) && (
                      <span className={t.change24hPct >= 0 ? "change-badge up" : "change-badge down"}>
                        {t.change24hPct >= 0 ? "+" : ""}{t.change24hPct.toFixed(1)}%
                      </span>
                    )}
                  </div>
                  <div className="launch-card-meta">
                    <span>Market cap <b>{usd(t.marketCapUsd)}</b></span>
                    <span>Volume <b>{usd(t.volume24hUsd)}</b></span>
                    <span>Holders <b>{typeof t.holders === "number" ? t.holders.toLocaleString("en-US") : "—"}</b></span>
                  </div>
                  <div className="launch-card-actions">
                    <button className="copy-ca" onClick={() => copy(t.address)}>
                      {copied === t.address ? <Check size={13} /> : <Copy size={13} />} {short(t.address)}
                    </button>
                    {swapBtn(t)}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="markets-table-wrap">
              <table className="markets-table">
                <thead>
                  <tr>
                    <th>#</th><th>Token</th><th>Pair</th><th>Last 24h</th>
                    <th>Market cap</th><th>Volume</th><th>Holders</th><th>Graduation</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {tokens.map((t, i) => (
                    <tr key={t.address} className="markets-row" onClick={(e) => openToken(e, t.address)}>
                      <td className="markets-rank">{(page - 1) * PAGE_SIZE + i + 1}</td>
                      <td>
                        <span className="markets-token">
                          {avatar(t)}
                          <span className="markets-token-text">
                            <strong>{t.name || "Unnamed token"} <small>${t.symbol}</small></strong>
                            <small>{[ago(t.launchedAt), feeNote(t)].filter(Boolean).join(" · ")}</small>
                          </span>
                        </span>
                      </td>
                      <td>
                        <span className="markets-pair">
                          {quoteLogo(t.quote?.address) && <img className="quote-logo" src={quoteLogo(t.quote?.address)} alt="" />}
                          {t.quote?.symbol ?? "HYPE"}
                        </span>
                      </td>
                      <td>{changeCell(t)}</td>
                      <td>{usd(t.marketCapUsd)}</td>
                      <td>{usd(t.volume24hUsd)}</td>
                      <td>{typeof t.holders === "number" ? t.holders.toLocaleString("en-US") : "—"}</td>
                      <td>{gradCell(t)}</td>
                      <td>{swapBtn(t)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="markets-pagination">
            <button disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>← Previous</button>
            <span>Page {page}{total !== null ? ` · ${total.toLocaleString("en-US")} markets` : ""}</span>
            <button disabled={loading || tokens.length < PAGE_SIZE} onClick={() => setPage((p) => p + 1)}>Next →</button>
          </div>
        </div>

        <aside className="markets-sidebar">
          <div className="markets-side-card">
            <h3>Moving now</h3>
            {moving.length === 0 ? (
              <p className="markets-side-empty">Loading…</p>
            ) : (
              moving.map((t) => (
                <a key={t.address} className="markets-moving-row" href={`#token/${t.address}`}>
                  {avatar(t)}
                  <span className="markets-moving-text">
                    <strong>{t.name || t.symbol}</strong>
                    <small>
                      {usd(t.volume1hUsd)} last hour
                      {typeof t.traders1h === "number" ? ` · ${t.traders1h} traders` : ""}
                    </small>
                  </span>
                  <b className={typeof t.change24hPct === "number" && t.change24hPct < 0 ? "detail-down" : "detail-up"}>
                    {typeof t.change24hPct === "number" ? `${t.change24hPct >= 0 ? "+" : ""}${t.change24hPct.toFixed(1)}%` : ""}
                  </b>
                </a>
              ))
            )}
          </div>
          <div className="markets-side-card">
            <h3>Live trades</h3>
            {liveTrades.length === 0 ? (
              <p className="markets-side-empty">Loading live trades…</p>
            ) : (
              liveTrades.map((x) => {
                const q = x.quoteAmount ? Number(x.quoteAmount) / 10 ** x.quoteDecimals : null;
                return (
                  <a key={`${x.tokenAddress}-${x.id}`} className={newTradeKeys.has(`${x.tokenAddress}-${x.id}`) ? "markets-live-row is-new" : "markets-live-row"} href={`#token/${x.tokenAddress}`}>
                    <b className={x.isBuy ? "detail-up" : "detail-down"}>{x.isBuy ? "Buy" : "Sell"}</b>
                    <span>${x.tokenSymbol}</span>
                    <span className="markets-live-amount">
                      {q !== null && x.quoteUsd ? usd(q * x.quoteUsd) : "—"}
                    </span>
                    <small>{ago(x.t)}</small>
                  </a>
                );
              })
            )}
            <p className="markets-side-note">From the most active markets, updates automatically every few seconds.</p>
          </div>
        </aside>
      </div>
    </section>
  );
}
