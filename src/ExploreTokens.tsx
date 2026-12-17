import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownUp, Check, Copy, LayoutGrid, List, RefreshCw, Search } from "lucide-react";
import type { SwapTarget } from "./SwapPanel";
import { SUPPORTED_QUOTES } from "./LaunchConfigPanel";
import { quoteLogo } from "./quoteLogos";
import { NotOfficialBadge, OfficialBadge, isOfficialTraxToken, useTraxNotOfficialBadges } from "./traxBadge";

// Markets table (Montra-style), all data live from the Montra API:
// /api/tokens?sort|stage|route|quote|search&page&limit, /candles for
// sparklines. Live trades come from on-chain hook swap events (below) so
// every market is covered — the API has no global trades feed.
// Nothing is invented.
const API = "https://api.montramarkets.xyz/api";
const PAGE_SIZE = 25;

type ApiToken = {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  poolId?: string;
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
  creator?: string;
  graduation?: { stage?: string; progressBps?: number };
};
type LiveTrade = {
  key: string; t: number; isBuy: boolean; tokenSymbol: string;
  tokenAddress: string; imageUrl?: string; usdValue: number | null;
};
type PoolInfo = {
  token: string; symbol: string; imageUrl?: string;
  quoteSymbol: string; quoteAddress: string; quoteDecimals: number; quoteUsd?: number;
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
  // Not official badge: any token named TRAX not launched by the official
  // TRAX deployer wallet, wherever it was launched.
  const notOfficialBadges = useTraxNotOfficialBadges([
    ...tokens,
    ...moving,
    ...liveTrades.map((x) => ({ address: x.tokenAddress, symbol: x.tokenSymbol }))
  ]);
  const isNotOfficial = (address: string) =>
    notOfficialBadges.has(address.toLowerCase());
  const isOfficial = (address: string) => isOfficialTraxToken(address);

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
  // covering EVERY Montra market, on-chain: the Montra API has no global
  // trades feed, so we poll swap events from the Montra hook (only Montra
  // pools emit them; ~22/min measured 14 Dec 2026, block time ~0.19s) and
  // match each with the PoolManager Swap log (amount0/amount1) in the same
  // tx. poolId → token/quote mapping is cached (localStorage), seeded from
  // API lists (volume/trending/new, which carry poolId); unknown pools are
  // resolved from the tx receipt (Transfer matching the swap amounts) +
  // token detail, then cached. Auto-poll every 6s, new rows highlighted,
  // relative times tick every second, pause hidden / resume on return.
  const [newTradeKeys, setNewTradeKeys] = useState<Set<string>>(new Set());
  const [, setNowTick] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let inFlight = false;
    let lastBlock = 0;
    let firstLoad = true;
    let seedAt = 0;
    const seen = new Set<string>();
    const poolMap = new Map<string, PoolInfo>();
    try {
      const raw = window.localStorage.getItem("montra-strategy.poolMap.v1");
      if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, PoolInfo>)) poolMap.set(k, v);
    } catch { /* storage unavailable */ }
    const savePoolMap = () => {
      try {
        window.localStorage.setItem(
          "montra-strategy.poolMap.v1",
          JSON.stringify(Object.fromEntries([...poolMap.entries()].slice(-600)))
        );
      } catch { /* storage unavailable */ }
    };

    const RPC = "https://rpc.elysium.kinetiq.xyz";
    const HOOK = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec";
    const POOL_MANAGER = "0xe2e105d3f7209a9da11f83ccf3e7398a753823f1";
    const HOOK_SWAP = "0x15730ea868812d088dd2b9d6e2b8b49c155ac9c26e899e6041cd67fbfb9806b8";
    const PM_SWAP = "0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f";
    const TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
    type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string };
    const rpc = async (method: string, params: unknown[]): Promise<unknown> => {
      const res = await fetch(RPC, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params })
      });
      const d = await res.json();
      if (d.error) throw new Error(d.error.message ?? "RPC error");
      return d.result;
    };
    const word = (data: string, i: number) => {
      const hex = data.slice(2 + i * 64, 2 + (i + 1) * 64);
      const v = BigInt("0x" + (hex || "0"));
      return v >= (1n << 255n) ? v - (1n << 256n) : v;
    };

    const seedPoolMap = async () => {
      const lists = await Promise.all(
        ["volume", "trending", "new"].map(async (sort) => {
          try {
            const res = await fetch(`${API}/tokens?sort=${sort}&limit=100`);
            if (!res.ok) return [] as ApiToken[];
            const d = await res.json();
            return (Array.isArray(d.tokens) ? d.tokens : []) as ApiToken[];
          } catch { return [] as ApiToken[]; }
        })
      );
      for (const t of lists.flat()) {
        if (!t.poolId || !t.address) continue;
        poolMap.set(t.poolId.toLowerCase(), {
          token: t.address,
          symbol: t.symbol,
          imageUrl: t.imageUrl,
          quoteSymbol: t.quote?.symbol ?? "HYPE",
          quoteAddress: t.quote?.address ?? "0x0000000000000000000000000000000000000000",
          quoteDecimals: t.quote?.decimals ?? 18,
          quoteUsd: t.quote?.usd
        });
      }
      seedAt = Date.now();
      savePoolMap();
      const movingRes = lists[0].slice(0, 5);
      if (!cancelled && movingRes.length) setMoving(movingRes);
    };

    // Resolve an unknown pool from its swap tx receipt: the token contract
    // is the Transfer whose value matches a PoolManager swap amount and
    // whose API detail confirms this poolId.
    const resolvePool = async (poolId: string, txHash: string, amounts: bigint[]): Promise<PoolInfo | null> => {
      try {
        const receipt = (await rpc("eth_getTransactionReceipt", [txHash])) as { logs?: Log[] } | null;
        const quoteAddrs = new Set(SUPPORTED_QUOTES.map((q) => q.address.toLowerCase()));
        const candidates = new Set<string>();
        for (const log of receipt?.logs ?? []) {
          if (log.topics[0] !== TRANSFER) continue;
          const addr = log.address.toLowerCase();
          if (quoteAddrs.has(addr) || addr === HOOK || addr === POOL_MANAGER) continue;
          const value = word(log.data, 0);
          if (amounts.some((a) => (a < 0n ? -a : a) === value)) candidates.add(addr);
        }
        for (const addr of candidates) {
          try {
            const res = await fetch(`${API}/tokens/${addr}`);
            if (!res.ok) continue;
            const d = await res.json();
            if (String(d.poolId ?? "").toLowerCase() !== poolId) continue;
            const info: PoolInfo = {
              token: String(d.address ?? addr),
              symbol: String(d.symbol ?? "?"),
              imageUrl: typeof d.imageUrl === "string" ? d.imageUrl : undefined,
              quoteSymbol: String(d.quote?.symbol ?? "HYPE"),
              quoteAddress: String(d.quote?.address ?? "0x0000000000000000000000000000000000000000"),
              quoteDecimals: typeof d.quote?.decimals === "number" ? d.quote.decimals : 18,
              quoteUsd: typeof d.quote?.usd === "number" ? d.quote.usd : undefined
            };
            poolMap.set(poolId, info);
            savePoolMap();
            return info;
          } catch { /* try next candidate */ }
        }
      } catch { /* unresolved this round; retried on next poll */ }
      return null;
    };

    const load = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        if (seedAt === 0 || Date.now() - seedAt > 60_000) await seedPoolMap();
        const headHex = (await rpc("eth_blockNumber", [])) as string;
        const head = parseInt(headHex, 16);
        const from = lastBlock === 0 ? Math.max(0, head - 1800) : lastBlock + 1;
        if (from > head) return;
        const [hookLogs, pmLogs, headBlock] = await Promise.all([
          rpc("eth_getLogs", [{ address: HOOK, topics: [HOOK_SWAP], fromBlock: "0x" + from.toString(16), toBlock: headHex }]) as Promise<Log[]>,
          rpc("eth_getLogs", [{ address: POOL_MANAGER, topics: [PM_SWAP], fromBlock: "0x" + from.toString(16), toBlock: headHex }]) as Promise<Log[]>,
          rpc("eth_getBlockByNumber", [headHex, false]) as Promise<{ timestamp: string } | null>
        ]);
        const headTs = headBlock ? parseInt(headBlock.timestamp, 16) * 1000 : Date.now();
        const pmByKey = new Map<string, Log>();
        for (const log of pmLogs) pmByKey.set(`${log.transactionHash}-${log.topics[1]?.toLowerCase()}`, log);

        const swaps = hookLogs
          .filter((l) => !seen.has(`${l.transactionHash}-${l.logIndex}`))
          .slice(-40);
        const fresh: LiveTrade[] = [];
        for (const log of swaps) {
          const key = `${log.transactionHash}-${log.logIndex}`;
          const poolId = (log.topics[1] ?? "").toLowerCase();
          const pm = pmByKey.get(`${log.transactionHash}-${poolId}`);
          if (!pm) continue; // retried next poll (not marked seen)
          const amount0 = word(pm.data, 0);
          const amount1 = word(pm.data, 1);
          let info = poolMap.get(poolId) ?? null;
          if (!info) info = await resolvePool(poolId, log.transactionHash, [amount0, amount1]);
          if (!info) continue; // unresolved; retried next poll
          seen.add(key);
          const tokenIs0 = info.token.toLowerCase() < info.quoteAddress.toLowerCase();
          const tokenDelta = tokenIs0 ? amount0 : amount1;
          const quoteDelta = tokenIs0 ? amount1 : amount0;
          const quoteAmount = Number(quoteDelta < 0n ? -quoteDelta : quoteDelta) / 10 ** info.quoteDecimals;
          fresh.push({
            key,
            t: headTs - (head - parseInt(log.blockNumber, 16)) * 190,
            // PoolManager Swap amounts are the trader's delta: token amount
            // positive = trader received the token (Buy), negative = Sell.
            isBuy: tokenDelta > 0n,
            tokenSymbol: info.symbol,
            tokenAddress: info.token,
            imageUrl: info.imageUrl,
            usdValue: info.quoteUsd ? quoteAmount * info.quoteUsd : null
          });
        }
        lastBlock = head;
        if (cancelled || fresh.length === 0) { firstLoad = false; return; }
        if (!firstLoad) {
          setNewTradeKeys(new Set(fresh.map((x) => x.key)));
          window.setTimeout(() => { if (!cancelled) setNewTradeKeys(new Set()); }, 2500);
        }
        firstLoad = false;
        setLiveTrades((prev) => [...fresh.reverse(), ...prev].slice(0, 12));
      } catch { /* sidebar keeps last data; next poll retries */ } finally {
        inFlight = false;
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
        quoteSymbol: t.quote?.symbol, quoteAddress: t.quote?.address,
        notOfficial: isNotOfficial(t.address)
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
                      <span>${t.symbol} · pair {quoteLogo(t.quote?.address) ? <img className="quote-logo" src={quoteLogo(t.quote?.address)} alt="" /> : null}{t.quote?.symbol ?? "HYPE"}{isOfficial(t.address) ? <> <OfficialBadge compact /></> : isNotOfficial(t.address) ? <> <NotOfficialBadge compact /></> : null}</span>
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
                            <strong>{t.name || "Unnamed token"} <small>${t.symbol}</small>{isOfficial(t.address) ? <OfficialBadge compact /> : isNotOfficial(t.address) ? <NotOfficialBadge compact /> : null}</strong>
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
                      {isOfficial(t.address) ? <> <OfficialBadge compact /></> : isNotOfficial(t.address) ? <> <NotOfficialBadge compact /></> : null}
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
              liveTrades.map((x) => (
                <a key={x.key} className={newTradeKeys.has(x.key) ? "markets-live-row is-new" : "markets-live-row"} href={`#token/${x.tokenAddress}`}>
                  <b className={x.isBuy ? "detail-up" : "detail-down"}>{x.isBuy ? "Buy" : "Sell"}</b>
                  {x.imageUrl ? <img className="markets-live-logo" src={x.imageUrl} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}
                  <span>${x.tokenSymbol}</span>
                  {isOfficial(x.tokenAddress) ? <OfficialBadge compact /> : isNotOfficial(x.tokenAddress) ? <NotOfficialBadge compact /> : null}
                  <span className="markets-live-amount">{usd(x.usdValue)}</span>
                  <small>{ago(x.t)}</small>
                </a>
              ))
            )}
            <p className="markets-side-note">Every Montra market, live on-chain — updates automatically every few seconds.</p>
          </div>
        </aside>
      </div>
    </section>
  );
}
