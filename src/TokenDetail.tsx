import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, Copy, ShieldAlert } from "lucide-react";
import {
  createPublicClient, defineChain, formatUnits, http, parseAbi,
  type Address, type Hex
} from "viem";
import SwapPanel, { type SwapTarget } from "./SwapPanel";
import { executeFeeClaim } from "./ClaimFeesPanel";
import { quoteLogo } from "./quoteLogos";
import {
  NotOfficialBadge,
  OfficialBadge,
  shouldShowTraxNotOfficialBadge,
  shouldShowTraxOfficialBadge,
  splitterLaunchedViaTrax
} from "./traxBadge";
import {
  getClaimedRecord,
  saveClaimedRecord,
  type ClaimedRecord
} from "./claimedStatus";

// Token detail page (#token/<address>), Montra-style layout in our design
// system. Every number comes from the Montra API token detail + candles
// endpoints — nothing is invented; unavailable fields render as "—".
const API = "https://api.montramarkets.xyz";
const INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"] as const;
type Interval = (typeof INTERVALS)[number];

type Detail = {
  address: string;
  name?: string;
  symbol?: string;
  imageUrl?: string;
  description?: string;
  creator?: string;
  recipient?: string;
  poolId?: string;
  splitter?: { address?: string; recipients?: string[]; shares?: number[] };
  quote?: { address?: string; symbol?: string; decimals?: number; usd?: number };
  supply?: string;
  burned?: string;
  price?: string;
  priceUsd?: number;
  marketCap?: string;
  marketCapUsd?: number;
  volume24hUsd?: number;
  change24hPct?: number | null;
  holders?: number;
  swaps?: number;
  totalFeePips?: number;
  recipientKind?: string;
  rewardsReceived?: string;
  metadata?: { twitter?: string; website?: string };
  stats?: {
    creatorClaimed?: string; creatorFees?: string; buys?: number; sells?: number;
    swaps?: number; protocolFees?: string; hookFees?: string;
  };
  pool?: {
    lpFeePips?: number; protocolFeePips?: number; totalFeePips?: number;
    feeFixed?: boolean; feeLocked?: boolean;
    earlyBuyFeeStartPips?: number; earlyBuyFeeWindow?: number; earlyBuyFeeUntil?: number;
  };
  live?: { creatorFee?: number; effectiveTotalFee?: string; creatorClaimable?: string };
  liquidity?: {
    outsideShareBps?: number; outsidePositions?: number;
    rivalPools?: number; rivalShare24hBps?: number;
  };
  graduation?: { stage?: string; progressBps?: number; graduatedAt?: number | null };
  lpLine?: { progressBps?: number; active?: boolean; activeAt?: number | null };
  config?: { id?: number } | null;
  choice?: { tier?: number; window?: number } | null;
};

type Candle = {
  t: number;
  open: string;
  high: string;
  low: string;
  close: string;
  volumeQuote?: string;
  quoteUsd?: number;
};

const num = (v?: string | number | null) => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const compact = (n: number | null, prefix = "") =>
  n === null
    ? "—"
    : prefix +
      (Math.abs(n) >= 1e9
        ? `${(n / 1e9).toLocaleString("en-US", { maximumFractionDigits: 2 })}B`
        : Math.abs(n) >= 1e6
          ? `${(n / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 })}M`
          : Math.abs(n) >= 1e3
            ? `${(n / 1e3).toLocaleString("en-US", { maximumFractionDigits: 1 })}K`
            : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
const usdPrice = (n: number | null) =>
  n === null
    ? "—"
    : n >= 1
      ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 4 })}`
      : `$${n.toPrecision(3)}`;
const tokenAmount = (raw?: string, decimals = 18) => {
  const n = num(raw);
  return n === null ? null : n / 10 ** decimals;
};

function CandleChart({
  candles,
  circTokens,
  currentMcapUsd
}: {
  candles: Candle[];
  circTokens: number | null;
  currentMcapUsd: number | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

  // Market-cap USD per candle: close (in quote) × quote USD × circulating.
  const points = useMemo(
    () =>
      candles
        .map((c) => {
          const close = num(c.close);
          const open = num(c.open);
          const high = num(c.high);
          const low = num(c.low);
          if (close === null || open === null || high === null || low === null || !circTokens) return null;
          const q = c.quoteUsd ?? 0;
          const f = q * circTokens;
          return {
            t: c.t,
            open: open * f,
            high: high * f,
            low: low * f,
            close: close * f,
            volume: (tokenAmount(c.volumeQuote) ?? 0) * q
          };
        })
        .filter((p): p is NonNullable<typeof p> => p !== null && p.close > 0),
    [candles, circTokens]
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap || points.length === 0) return;
    const draw = () => {
      const width = wrap.clientWidth;
      const height = 340;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      const axisW = 64;
      const volH = 44;
      const chartW = width - axisW;
      const chartH = height - volH - 22;
      let min = Math.min(...points.map((p) => p.low));
      let max = Math.max(...points.map((p) => p.high));
      if (max === min) { max *= 1.01; min *= 0.99; }
      const pad = (max - min) * 0.08;
      max += pad; min -= pad;
      const y = (v: number) => 6 + (1 - (v - min) / (max - min)) * chartH;
      const step = chartW / points.length;
      const bodyW = Math.max(1, Math.min(9, step * 0.62));
      const maxVol = Math.max(...points.map((p) => p.volume), 1e-9);

      ctx.font = "11px 'IBM Plex Mono', monospace";
      // Grid + axis labels
      for (let i = 0; i <= 4; i++) {
        const v = min + ((max - min) * i) / 4;
        const yy = y(v);
        ctx.strokeStyle = "rgba(255,255,255,0.06)";
        ctx.beginPath(); ctx.moveTo(0, yy); ctx.lineTo(chartW, yy); ctx.stroke();
        ctx.fillStyle = "#73907f";
        ctx.fillText(compact(v, "$"), chartW + 8, yy + 4);
      }
      // Volume bars
      points.forEach((p, i) => {
        const x = i * step + step / 2;
        const h = (p.volume / maxVol) * volH;
        ctx.fillStyle = p.close >= p.open ? "rgba(23,217,174,0.35)" : "rgba(255,110,110,0.35)";
        ctx.fillRect(x - bodyW / 2, height - 22 - h, bodyW, h);
      });
      // Candles
      points.forEach((p, i) => {
        const x = i * step + step / 2;
        const up = p.close >= p.open;
        ctx.strokeStyle = up ? "#17d9ae" : "#ff6e6e";
        ctx.fillStyle = up ? "#17d9ae" : "#ff6e6e";
        ctx.beginPath(); ctx.moveTo(x, y(p.high)); ctx.lineTo(x, y(p.low)); ctx.stroke();
        const top = y(Math.max(p.open, p.close));
        const bottom = y(Math.min(p.open, p.close));
        ctx.fillRect(x - bodyW / 2, top, bodyW, Math.max(1, bottom - top));
      });
      // Current mcap dashed line + tag
      const last = currentMcapUsd ?? points[points.length - 1].close;
      const ly = y(last);
      ctx.strokeStyle = "rgba(95,245,200,0.55)";
      ctx.setLineDash([5, 5]);
      ctx.beginPath(); ctx.moveTo(0, ly); ctx.lineTo(chartW, ly); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "#17d9ae";
      const label = compact(last, "$");
      const tw = ctx.measureText(label).width + 12;
      ctx.beginPath();
      ctx.roundRect(chartW + 2, ly - 10, Math.min(tw, axisW - 2), 20, 5);
      ctx.fill();
      ctx.fillStyle = "#03241b";
      ctx.fillText(label, chartW + 8, ly + 4);
      // Hover crosshair
      if (hover !== null && points[hover]) {
        const x = hover * step + step / 2;
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, height - 22); ctx.stroke();
      }
      // Time labels (first / middle / last)
      ctx.fillStyle = "#73907f";
      [0, Math.floor(points.length / 2), points.length - 1].forEach((i) => {
        const d = new Date(points[i].t);
        const text = d.toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
        ctx.fillText(text, Math.min(Math.max(0, i * step - 30), chartW - 90), height - 6);
      });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [points, hover, currentMcapUsd]);

  if (points.length === 0) {
    return <div className="detail-chart-empty">No candle data for this timeframe yet.</div>;
  }
  const hovered = hover !== null ? points[hover] : null;
  return (
    <div className="detail-chart-wrap" ref={wrapRef}>
      <canvas
        ref={canvasRef}
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const idx = Math.floor(((e.clientX - rect.left) / (rect.width - 64)) * points.length);
          setHover(idx >= 0 && idx < points.length ? idx : null);
        }}
        onMouseLeave={() => setHover(null)}
      />
      {hovered && (
        <div className="detail-chart-hover">
          {new Date(hovered.t).toLocaleString("en-US")} · Market cap {compact(hovered.close, "$")} · Vol {compact(hovered.volume, "$")}
        </div>
      )}
    </div>
  );
}

const EXPLORER = "https://elysium.kinetiq.xyz/explorer";

type Trade = {
  id: number; txHash?: string; t: number; sender?: string; isBuy: boolean;
  quoteAmount?: string; tokenAmount?: string; price?: string;
};
type Holder = { address: string; balance?: string; pct?: number; isCreator?: boolean };
type FeeEvent = {
  id: number; kind?: string; txHash?: string; t: number;
  holder?: string; actor?: string; amount?: string;
};

const shortAddr = (a?: string) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "—");
const relTime = (t: number) => {
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 60) return `${sec}s ago`;
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return `${Math.floor(sec / 86400)}d ago`;
};
const amountFmt = (n: number | null) =>
  n === null ? "—" : n >= 1000 ? compact(n) : n.toLocaleString("en-US", { maximumFractionDigits: 4 });

// Trades / Holders / Fee activity, all from Montra API:
// /trades?limit&before=<id>, /holders?limit, /rewards?limit&before=<id>.
function ActivityTabs({ address, quoteSymbol, quoteDecimals, quoteUsd, tokenSymbol }: {
  address: string; quoteSymbol: string; quoteDecimals: number;
  quoteUsd: number | null; tokenSymbol: string;
}) {
  const [tab, setTab] = useState<"trades" | "holders" | "fees">("trades");
  const [trades, setTrades] = useState<Trade[]>([]);
  const [holders, setHolders] = useState<Holder[]>([]);
  const [holderMeta, setHolderMeta] = useState<{ count?: number; top10Pct?: number }>({});
  const [fees, setFees] = useState<FeeEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [moreLoading, setMoreLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [, setTick] = useState(0);
  const base = `${API}/api/tokens/${address.toLowerCase()}`;

  const loadTrades = async (before?: number) => {
    const res = await fetch(`${base}/trades?limit=30${before ? `&before=${before}` : ""}`);
    if (!res.ok) throw new Error(String(res.status));
    const d = await res.json();
    return (Array.isArray(d.trades) ? d.trades : []) as Trade[];
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setFailed(false);
    setTrades([]); setHolders([]); setFees([]);
    (async () => {
      try {
        const [t, h, f] = await Promise.all([
          loadTrades(),
          fetch(`${base}/holders?limit=50`).then((r) => (r.ok ? r.json() : null)),
          fetch(`${base}/rewards?limit=30`).then((r) => (r.ok ? r.json() : null))
        ]);
        if (cancelled) return;
        setTrades(t);
        if (h) { setHolders(Array.isArray(h.holders) ? h.holders : []); setHolderMeta({ count: h.count, top10Pct: h.top10Pct }); }
        if (f) setFees(Array.isArray(f.events) ? f.events : []);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address]);

  // Live trades: auto-poll every 6s while the Trades tab is visible, new
  // rows prepend with a highlight; relative times tick every second.
  // Pauses while the tab is hidden, resumes instantly on return.
  const [newTradeIds, setNewTradeIds] = useState<Set<number>>(new Set());
  const [pendingNew, setPendingNew] = useState(0);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tab !== "trades") return;
    let inFlight = false;
    const load = async () => {
      if (document.hidden || inFlight) return;
      inFlight = true;
      try {
        const fresh = await loadTrades();
        setTrades((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          const added = fresh.filter((x) => !seen.has(x.id));
          if (added.length === 0) return prev;
          if (prev.length > 0) {
            setNewTradeIds(new Set(added.map((x) => x.id)));
            window.setTimeout(() => setNewTradeIds(new Set()), 2500);
            // Scrolled down reading history: don't yank the view. Keep the
            // same rows in place and offer a "new trades" jump instead.
            const wrap = tableWrapRef.current;
            if (wrap && wrap.scrollTop > 40) {
              setPendingNew((n) => n + added.length);
              const keep = wrap.scrollTop;
              const rowH = wrap.querySelector("tbody tr")?.getBoundingClientRect().height ?? 41;
              requestAnimationFrame(() => { wrap.scrollTop = keep + added.length * rowH; });
            }
          }
          return [...added, ...prev].sort((a, b) => b.id - a.id).slice(0, Math.max(prev.length, 30));
        });
      } catch { /* keep showing last data */ } finally { inFlight = false; }
    };
    const poll = window.setInterval(load, 6000);
    const tick = window.setInterval(() => { if (!document.hidden) setTick((x) => x + 1); }, 1000);
    const onVisible = () => { if (!document.hidden) load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, address]);

  const loadMore = async () => {
    setMoreLoading(true);
    try {
      if (tab === "trades" && trades.length) {
        const older = await loadTrades(trades[trades.length - 1].id);
        setTrades((prev) => [...prev, ...older.filter((x) => !prev.some((y) => y.id === x.id))]);
      } else if (tab === "holders") {
        const res = await fetch(`${base}/holders?limit=${holders.length + 50}`);
        if (res.ok) { const d = await res.json(); if (Array.isArray(d.holders)) setHolders(d.holders); }
      } else if (tab === "fees" && fees.length) {
        const res = await fetch(`${base}/rewards?limit=30&before=${fees[fees.length - 1].id}`);
        if (res.ok) {
          const d = await res.json();
          const older = (Array.isArray(d.events) ? d.events : []) as FeeEvent[];
          setFees((prev) => [...prev, ...older.filter((x) => !prev.some((y) => y.id === x.id))]);
        }
      }
    } catch { /* keep current rows */ } finally { setMoreLoading(false); }
  };

  const tabs = [
    { id: "trades" as const, label: "Trades" },
    { id: "holders" as const, label: "Holders" },
    { id: "fees" as const, label: "Fee activity" }
  ];

  const loadMoreBtn = !loading && !failed &&
    ((tab === "trades" && trades.length >= 30) ||
      (tab === "holders" && holders.length >= 50 && (holderMeta.count ?? 0) > holders.length) ||
      (tab === "fees" && fees.length >= 30)) ? (
      <button className="detail-load-more" onClick={loadMore} disabled={moreLoading}>
        {moreLoading ? "Loading…" : "Load more"}
      </button>
    ) : null;

  return (
    <div className="detail-activity-card">
      <div className="detail-activity-tabs" role="tablist" aria-label="Token activity">
        {tabs.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id}
            className={tab === t.id ? "detail-activity-tab active" : "detail-activity-tab"}
            onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
        {tab === "holders" && holderMeta.count !== undefined && (
          <span className="detail-activity-meta">
            {holderMeta.count.toLocaleString("en-US")} holders
            {holderMeta.top10Pct !== undefined ? ` · top 10 hold ${holderMeta.top10Pct.toFixed(1)}%` : ""}
          </span>
        )}
      </div>

      {loading ? (
        <div className="detail-activity-empty">Loading activity…</div>
      ) : failed ? (
        <div className="detail-activity-empty">Could not load activity from Montra right now.</div>
      ) : tab === "trades" ? (
        trades.length === 0 ? (
          <div className="detail-activity-empty">No trades yet for this token.</div>
        ) : (
          <div className="detail-table-wrap" ref={tableWrapRef} onScroll={(e) => { if (e.currentTarget.scrollTop < 40) setPendingNew(0); }}>
            <table className="detail-table">
              <thead><tr>
                <th>Side</th><th>{quoteSymbol}</th><th>Dollars</th><th>{tokenSymbol}</th>
                <th>Price</th><th>Trader</th><th>When</th>
              </tr></thead>
              <tbody>
                {trades.map((t) => {
                  const q = tokenAmount(t.quoteAmount, quoteDecimals);
                  const tok = tokenAmount(t.tokenAmount);
                  return (
                    <tr key={t.id} className={newTradeIds.has(t.id) ? "is-new" : undefined}>
                      <td className={t.isBuy ? "detail-up" : "detail-down"}>{t.isBuy ? "Buy" : "Sell"}</td>
                      <td>{amountFmt(q)}</td>
                      <td>{q !== null && quoteUsd ? `$${(q * quoteUsd).toLocaleString("en-US", { maximumFractionDigits: 2 })}` : "—"}</td>
                      <td>{amountFmt(tok)}</td>
                      <td>{num(t.price)?.toPrecision(4) ?? "—"}</td>
                      <td>
                        {t.sender
                          ? <a href={`${EXPLORER}/address/${t.sender}`} target="_blank" rel="noreferrer">{shortAddr(t.sender)}</a>
                          : "—"}
                      </td>
                      <td title={new Date(t.t).toLocaleString("en-US")}>
                        {t.txHash
                          ? <a href={`${EXPLORER}/tx/${t.txHash}`} target="_blank" rel="noreferrer">{relTime(t.t)}</a>
                          : relTime(t.t)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {loadMoreBtn}
          </div>
        )
      ) : tab === "holders" ? (
        holders.length === 0 ? (
          <div className="detail-activity-empty">No holder data yet for this token.</div>
        ) : (
          <div className="detail-table-wrap" ref={tableWrapRef} onScroll={(e) => { if (e.currentTarget.scrollTop < 40) setPendingNew(0); }}>
            <table className="detail-table">
              <thead><tr><th>#</th><th>Holder</th><th>Balance</th><th>% supply</th></tr></thead>
              <tbody>
                {holders.map((h, i) => (
                  <tr key={h.address}>
                    <td>{i + 1}</td>
                    <td>
                      <a href={`${EXPLORER}/address/${h.address}`} target="_blank" rel="noreferrer">{shortAddr(h.address)}</a>
                      {h.isCreator ? <span className="detail-creator-badge">creator</span> : null}
                    </td>
                    <td>{amountFmt(tokenAmount(h.balance))} {tokenSymbol}</td>
                    <td>{h.pct !== undefined ? `${h.pct.toFixed(2)}%` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {loadMoreBtn}
          </div>
        )
      ) : fees.length === 0 ? (
        <div className="detail-activity-empty">
          No fee distributions yet. Fees paid to a wallet are claimed from the Claim fees page;
          holder-fee tokens show each distribution here as it happens.
        </div>
      ) : (
        <div className="detail-table-wrap" ref={tableWrapRef} onScroll={(e) => { if (e.currentTarget.scrollTop < 40) setPendingNew(0); }}>
          <table className="detail-table">
            <thead><tr><th>Event</th><th>Amount</th><th>Recipient</th><th>When</th></tr></thead>
            <tbody>
              {fees.map((f) => (
                <tr key={f.id}>
                  <td>{(f.kind ?? "Fee").replace(/([a-z])([A-Z])/g, "$1 $2")}</td>
                  <td>{amountFmt(tokenAmount(f.amount, quoteDecimals))} {quoteSymbol}</td>
                  <td>
                    {f.holder
                      ? <a href={`${EXPLORER}/address/${f.holder}`} target="_blank" rel="noreferrer">{shortAddr(f.holder)}</a>
                      : "—"}
                  </td>
                  <td title={new Date(f.t).toLocaleString("en-US")}>
                    {f.txHash
                      ? <a href={`${EXPLORER}/tx/${f.txHash}`} target="_blank" rel="noreferrer">{relTime(f.t)}</a>
                      : relTime(f.t)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {loadMoreBtn}
        </div>
      )}

      {tab === "trades" && pendingNew > 0 && (
        <button
          className="detail-new-trades"
          onClick={() => {
            tableWrapRef.current?.scrollTo({ top: 0, behavior: "smooth" });
            setPendingNew(0);
          }}
        >
          ↑ {pendingNew} new trade{pendingNew === 1 ? "" : "s"}
        </button>
      )}
    </div>
  );
}

// Creator fees card (Montra-style, under the Buy/Sell panel).
// Data mapping, verified read-only 14 Dec 2026:
// - Claimed = stats.creatorClaimed (API).
// - Claimable now = exact on-chain simulation: hook.claim(poolId, to) from
//   the recipient (creator/wallet kinds; EWALLET sim = creatorFees −
//   creatorClaimed to the wei), splitter.distribute() total for split
//   tokens (Blobcat sim = 0.00066 BLOB = creatorFees). API creatorFees is
//   NOT lifetime for "wallet" kind (MONTRA: fees < claimed while on-chain
//   claimable is 13,441 KNTQ), so it is only a fallback if simulation fails.
// - Earned so far = Claimed + Claimable now.
// - Split tokens: distribute() only pulls fees from the hook into the
//   splitter and credits owed(address) — it pays nobody. Claimable now =
//   totalOwed + distribute simulation; this wallet's claimable = its owed
//   balance + its share of the pending simulation. The claim itself runs
//   distribute (if pending) then collect(wallet, owed) so funds land.
// - Holders kind: fees stream to holders; claimable now is honestly 0.
const HOOK = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec" as Address;
const PLATFORM_WALLET = "0x49c8a3823c5b0ef47b589c0ded492e55dd474de7";
const feeClient = createPublicClient({
  chain: defineChain({
    id: 99901,
    name: "Elysium",
    nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
    rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } }
  }),
  transport: http("https://rpc.elysium.kinetiq.xyz")
});
const hookClaimAbi = parseAbi(["function claim(bytes32 poolId, address to) returns (uint256)"]);
const splitterDistributeAbi = parseAbi([
  "function distribute() returns (uint256)",
  "function owed(address) view returns (uint256)",
  "function totalOwed() view returns (uint256)"
]);

function CreatorFeesCard({ detail, walletAddress, onConnect, getProvider, onClaimed }: {
  detail: Detail;
  walletAddress: string;
  onConnect: () => void;
  getProvider: Props["getProvider"];
  onClaimed: () => void;
}) {
  const kind = detail.recipientKind ?? "";
  const decimals = detail.quote?.decimals ?? 18;
  const quoteSymbol = detail.quote?.symbol ?? "HYPE";
  const quoteUsd = num(detail.quote?.usd);
  const claimed = BigInt(detail.stats?.creatorClaimed ?? "0");
  const creatorFees = BigInt(detail.stats?.creatorFees ?? "0");
  const [claimedRecord, setClaimedRecord] = useState<ClaimedRecord | null>(null);
  const [claimable, setClaimable] = useState<bigint | null>(null);
  const [pendingTotal, setPendingTotal] = useState<bigint>(0n);
  const [myOwed, setMyOwed] = useState<bigint>(0n);
  const [claiming, setClaiming] = useState(false);
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const [copiedAddr, setCopiedAddr] = useState("");

  useEffect(() => {
    setClaimedRecord(
      walletAddress ? getClaimedRecord(walletAddress, detail.address, "fees") ?? null : null
    );
  }, [walletAddress, detail.address]);

  useEffect(() => {
    let cancelled = false;
    const fallback = () => {
      const fees = BigInt(detail.stats?.creatorFees ?? "0");
      return fees > claimed ? fees - claimed : 0n;
    };
    const load = async () => {
      if (document.hidden && claimable !== null) return;
      try {
        let value: bigint;
        if (kind === "holders") {
          value = 0n;
        } else if (kind === "splitter" && detail.splitter?.address) {
          const splitter = detail.splitter.address as Address;
          const [pending, totalOwed, owed] = await Promise.all([
            feeClient.simulateContract({
              address: splitter,
              abi: splitterDistributeAbi,
              functionName: "distribute",
              account: "0x0000000000000000000000000000000000000001" as Address
            }).then((r) => r.result as bigint),
            feeClient.readContract({
              address: splitter, abi: splitterDistributeAbi, functionName: "totalOwed"
            }) as Promise<bigint>,
            walletAddress
              ? feeClient.readContract({
                  address: splitter, abi: splitterDistributeAbi,
                  functionName: "owed", args: [walletAddress as Address]
                }) as Promise<bigint>
              : Promise.resolve(0n)
          ]);
          if (!cancelled) {
            setPendingTotal(pending);
            setMyOwed(owed);
          }
          value = totalOwed + pending;
        } else if (detail.poolId && detail.recipient) {
          const { result } = await feeClient.simulateContract({
            address: HOOK,
            abi: hookClaimAbi,
            functionName: "claim",
            args: [detail.poolId as Hex, detail.recipient as Address],
            account: detail.recipient as Address
          });
          value = result as bigint;
        } else {
          value = fallback();
        }
        if (!cancelled) setClaimable(value);
      } catch {
        if (!cancelled) setClaimable(fallback());
      }
    };
    void load();
    const poll = window.setInterval(load, 20000);
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail.address, detail.stats?.creatorFees, detail.stats?.creatorClaimed, kind, walletAddress]);

  const earned = claimable === null ? null : claimed + claimable;
  const fmt = (raw: bigint | null) => {
    if (raw === null) return "…";
    const value = Number(formatUnits(raw, decimals));
    const text = value === 0
      ? "0"
      : value >= 1000
        ? compact(value)
        : value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 6 : 4 });
    const usd = quoteUsd && value > 0
      ? ` · $${(value * quoteUsd).toLocaleString("en-US", { maximumFractionDigits: value * quoteUsd < 1 ? 4 : 2 })}`
      : "";
    return `${text} ${quoteSymbol}${usd}`;
  };

  const recipients: { address: string; shareBps: number; tag?: string }[] =
    kind === "splitter" && detail.splitter?.recipients?.length
      ? detail.splitter.recipients.map((address, i) => ({
          address,
          shareBps: Number(detail.splitter?.shares?.[i] ?? 0),
          tag: address.toLowerCase() === PLATFORM_WALLET
            ? "TRAX platform"
            : detail.creator && address.toLowerCase() === detail.creator.toLowerCase()
              ? "creator"
              : undefined
        }))
      : detail.recipient
        ? [{
            address: detail.recipient,
            shareBps: 10000,
            tag: kind === "holders"
              ? "streams to holders"
              : detail.creator && detail.recipient.toLowerCase() === detail.creator.toLowerCase()
                ? "creator"
                : undefined
          }]
        : [];

  const myShare = walletAddress
    ? recipients.find((r) => r.address.toLowerCase() === walletAddress.toLowerCase())
    : undefined;
  const myClaimable = claimable !== null && myShare
    ? kind === "splitter"
      ? myOwed + (pendingTotal * BigInt(myShare.shareBps)) / 10000n
      : (claimable * BigInt(myShare.shareBps)) / 10000n
    : 0n;
  // Claimed state: nothing is claimable on-chain for this wallet and fees
  // were paid before. On-chain claimable always wins over a stale record
  // (e.g. owed sitting in the splitter after an earlier distribute).
  const claimedStatus = kind !== "holders" && !!myShare && claimable !== null &&
    myClaimable === 0n && (claimed > 0n || !!claimedRecord);
  const canClaim = kind !== "holders" && !!myShare && myClaimable > 0n && !claimedStatus;
  const displayClaimable = claimedStatus ? 0n : claimable;

  const handleClaim = async () => {
    if (!walletAddress) { onConnect(); return; }
    setClaiming(true);
    setStatus("Claiming creator fees…");
    setTxHash("");
    try {
      const hash = await executeFeeClaim({
        kind,
        poolId: detail.poolId ?? "",
        splitter: detail.splitter?.address,
        walletAddress,
        getProvider
      });
      const record: ClaimedRecord = {
        amount: myClaimable.toString(),
        baselineFees: creatorFees.toString(),
        baselineClaimed: claimed.toString(),
        baselineTotalClaimable: (claimable ?? 0n).toString(),
        at: Date.now(),
        tx: hash
      };
      saveClaimedRecord(walletAddress, detail.address, "fees", record);
      setClaimedRecord(record);
      setTxHash(hash);
      setStatus(`Claimed ${fmt(myClaimable)}.`);
      onClaimed();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Claim failed.";
      setStatus(/user rejected|denied/i.test(message)
        ? "Cancelled in wallet — nothing was sent."
        : `Claim couldn't execute. Nothing was sent. (${message.slice(0, 140)})`);
    } finally {
      setClaiming(false);
    }
  };

  const copyAddr = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopiedAddr(addr);
      window.setTimeout(() => setCopiedAddr(""), 1600);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="creator-fees-card">
      <h3>Creator fees</h3>
      {recipients.map((r) => (
        <div className="creator-fees-row" key={r.address}>
          <span>
            Paid to{r.tag ? ` · ${r.tag}` : ""}
            {kind === "splitter" ? ` · ${r.shareBps / 100}%` : ""}
          </span>
          <b>
            <a href={`${EXPLORER}/address/${r.address}`} target="_blank" rel="noreferrer">
              {shortAddr(r.address)}
            </a>
            <button className="creator-fees-copy" onClick={() => copyAddr(r.address)} aria-label="Copy address">
              {copiedAddr === r.address ? <Check size={12} /> : <Copy size={12} />}
            </button>
          </b>
        </div>
      ))}
      {kind === "splitter" && claimable !== null && recipients.length > 1 && (
        recipients.map((r) => (
          <div className="creator-fees-row sub" key={`share-${r.address}`}>
            <span>Claimable · {shortAddr(r.address)}</span>
            <b>{fmt(((displayClaimable ?? 0n) * BigInt(r.shareBps)) / 10000n)}</b>
          </div>
        ))
      )}
      <div className="creator-fees-row">
        <span>Earned so far</span>
        <b>{quoteLogo(detail.quote?.address) && <img className="quote-logo" src={quoteLogo(detail.quote?.address)} alt="" />}{fmt(earned)}</b>
      </div>
      <div className="creator-fees-row">
        <span>Claimed</span>
        <b>{fmt(claimed)}</b>
      </div>
      <div className="creator-fees-row">
        <span>Claimable now</span>
        <b>{fmt(displayClaimable)}</b>
      </div>
      {canClaim ? (
        <button className="primary-button creator-fees-claim" onClick={handleClaim} disabled={claiming}>
          {claiming ? "Claiming…" : `Claim ${fmt(myClaimable)}`}
        </button>
      ) : claimedStatus ? (
        <button className="primary-button creator-fees-claim claimed-button" disabled>
          Claimed ✓
        </button>
      ) : (
        <p className="creator-fees-note">
          {kind === "holders"
            ? "Creator fees stream to holders automatically — there is no wallet claim for this token."
            : "Only the address this token pays can claim it; nobody can send it there for them."}
        </p>
      )}
      {status && (
        <p className="creator-fees-note">
          {status}
          {txHash && (
            <> <a href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noreferrer">
              View tx <ArrowUpRight size={12} />
            </a></>
          )}
        </p>
      )}
    </div>
  );
}

// Market-data panels (Montra-style): Fees so far / Liquidity / Fee per
// trade. Every field from the token detail API, verified 14 Dec 2026
// against MONTRA (wallet, 1%), Blobcat (splitter 90/10) and BLOB (holders):
// - Creator share = stats.creatorClaimed + live.creatorClaimable
//   (MONTRA: 1,130,258 + 13,442 = 1,143,700 KNTQ, matches Montra UI).
// - To Montra = stats.protocolFees. Total paid = creator share + protocol.
// - Split bar pips: pool.lpFeePips / pool.protocolFeePips / live.creatorFee
//   (MONTRA 6000/4000/0; BLOB 1000/4000/5000; Blobcat 1000/4000/6000).
// - Liquidity: liquidity.outsideShareBps / outsidePositions / rivalPools.
// - Anti-snipe: pool.earlyBuyFeeStartPips/Window/Until (MONTRA 99%, 300s,
//   ended). Launch terms: config.id row, or choice tier/window (launchWith).
function MarketDataPanels({ detail }: { detail: Detail }) {
  const decimals = detail.quote?.decimals ?? 18;
  const quoteSymbol = detail.quote?.symbol ?? "HYPE";
  const kind = detail.recipientKind ?? "";
  const amt = (raw?: string) => tokenAmount(raw, decimals);
  const fmtAmt = (n: number | null) =>
    n === null ? "—" : `${n >= 1000 ? compact(n) : n.toLocaleString("en-US", { maximumFractionDigits: n < 1 && n > 0 ? 6 : 3 })} ${quoteSymbol}`;
  const pct = (pips?: number) =>
    pips === undefined ? "—" : `${(pips / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

  const claimed = amt(detail.stats?.creatorClaimed);
  const claimable = amt(detail.live?.creatorClaimable);
  const creatorShare = claimed !== null && claimable !== null ? claimed + claimable : null;
  const toMontra = amt(detail.stats?.protocolFees);
  const totalPaid = creatorShare !== null && toMontra !== null ? creatorShare + toMontra : null;
  const swaps = detail.stats?.swaps ?? detail.swaps;
  const lpPips = detail.pool?.lpFeePips;
  const protocolPips = detail.pool?.protocolFeePips;
  const creatorPips = detail.live?.creatorFee;
  const splitTotal = (lpPips ?? 0) + (protocolPips ?? 0) + (creatorPips ?? 0);
  const bar = (pips?: number) => (splitTotal > 0 && pips ? `${(pips / splitTotal) * 100}%` : "0%");

  const grad = detail.graduation;
  const gradText = !grad
    ? "—"
    : grad.stage === "graduated"
      ? grad.graduatedAt
        ? `Graduated ${new Date(grad.graduatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`
        : "From launch · for good"
      : `${((grad.progressBps ?? 0) / 100).toFixed(1)}% to graduation`;
  const lp = detail.lpLine;
  const lpText = !lp
    ? "—"
    : lp.active
      ? lp.activeAt
        ? `Active since ${new Date(lp.activeAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · LPs earn ${pct(lpPips)}`
        : `From launch · LPs earn ${pct(lpPips)}`
      : `${((lp.progressBps ?? 0) / 100).toFixed(1)}% to LP line`;

  const earlyPips = detail.pool?.earlyBuyFeeStartPips ?? 0;
  const earlyUntil = detail.pool?.earlyBuyFeeUntil ?? 0;
  const earlyWindow = detail.pool?.earlyBuyFeeWindow ?? 0;
  const antiSnipe = earlyPips > 0
    ? `${earlyUntil && earlyUntil < Date.now() ? "ended" : "active"} · ${pct(earlyPips)} at launch to the pool's fee${earlyWindow ? ` over ${earlyWindow >= 60 ? `${Math.round(earlyWindow / 60)} minutes` : `${earlyWindow} seconds`}` : ""}`
    : "None";

  const launchTerms = detail.config?.id !== undefined
    ? `Row ${detail.config.id} · a launch row the factory published`
    : detail.choice
      ? `launchWith · fee tier ${detail.choice.tier ?? "—"} · anti-snipe window ${detail.choice.window ?? 0}`
      : "—";

  const splitRecipients =
    kind === "splitter" && detail.splitter?.recipients?.length
      ? detail.splitter.recipients.map((address, i) => ({
          address,
          shareBps: Number(detail.splitter?.shares?.[i] ?? 0),
          tag: address.toLowerCase() === PLATFORM_WALLET ? "TRAX platform" : "creator"
        }))
      : null;

  const liq = detail.liquidity;

  return (
    <div className="detail-market-grid">
      <div className="detail-market-col">
        <div className="creator-fees-card">
          <div className="detail-market-head">
            <h3>Fees so far</h3>
            {swaps !== undefined && <span>{swaps.toLocaleString("en-US")} trades</span>}
          </div>
          <div className="creator-fees-row"><span>Total paid</span><b>{fmtAmt(totalPaid)}</b></div>
          <div className="creator-fees-row">
            <span>{kind === "holders" ? "The holders' share" : "The creator's share"}</span>
            <b>{fmtAmt(creatorShare)}</b>
          </div>
          {splitRecipients && creatorShare !== null && splitRecipients.map((r) => (
            <div className="creator-fees-row sub" key={r.address}>
              <span>· {r.tag} {r.shareBps / 100}%</span>
              <b>{fmtAmt((creatorShare * r.shareBps) / 10000)}</b>
            </div>
          ))}
          <div className="creator-fees-row"><span>To Montra</span><b>{fmtAmt(toMontra)}</b></div>
          <div className="creator-fees-row"><span>To liquidity</span><b>{pct(lpPips)} of each trade</b></div>
          <p className="creator-fees-note">
            Counted in {quoteSymbol}. The total leaves out what outside liquidity providers
            earn, and the launch liquidity's fees in the token itself, which are burned.
          </p>
        </div>

        <div className="creator-fees-card">
          <h3>Liquidity</h3>
          <p className="creator-fees-note detail-market-lead">
            {pct(lpPips)} of every trade goes to the liquidity in range, pro rata. Anyone may
            add liquidity; the launch liquidity is locked for good.
          </p>
          <div className="creator-fees-row">
            <span>Outside liquidity</span>
            <b>{liq?.outsideShareBps !== undefined ? `${(liq.outsideShareBps / 100).toFixed(2)}% of what trades meet now` : "—"}</b>
          </div>
          <div className="creator-fees-row">
            <span>Outside positions</span>
            <b>{liq?.outsidePositions !== undefined ? liq.outsidePositions.toLocaleString("en-US") : "—"}</b>
          </div>
          <div className="creator-fees-row">
            <span>Other pools</span>
            <b>
              {liq?.rivalPools !== undefined
                ? `${liq.rivalPools}${liq.rivalShare24hBps !== undefined ? ` · ${(liq.rivalShare24hBps / 100).toFixed(2)}% of the last day's trading` : ""}`
                : "—"}
            </b>
          </div>
          <a
            className="primary-button detail-add-liquidity"
            href={`https://montramarkets.xyz/token/${detail.address}`}
            target="_blank"
            rel="noreferrer"
          >
            Add liquidity on Montra <ArrowUpRight size={14} />
          </a>
        </div>
      </div>

      <div className="creator-fees-card">
        <div className="detail-market-head">
          <h3>Fee {pct(detail.totalFeePips)} per trade</h3>
          <span>{kind === "holders" ? "Pays holders" : kind === "splitter" ? "Pays a split" : "Pays a wallet"}</span>
        </div>
        <div className="detail-fee-bar" aria-hidden="true">
          <span className="detail-fee-bar-lp" style={{ width: bar(lpPips) }} />
          <span className="detail-fee-bar-protocol" style={{ width: bar(protocolPips) }} />
          <span className="detail-fee-bar-creator" style={{ width: bar(creatorPips) }} />
        </div>
        <div className="detail-fee-legend">
          <span>Liquidity {pct(lpPips)}</span>
          <span>Montra {pct(protocolPips)}</span>
          <span>{kind === "holders" ? "Holders" : "Creator"} {pct(creatorPips)}</span>
        </div>
        <div className="creator-fees-row"><span>Graduation</span><b>{gradText}</b></div>
        <div className="creator-fees-row"><span>LP line</span><b>{lpText}</b></div>
        <div className="creator-fees-row">
          <span>Total</span>
          <b>{detail.pool?.feeFixed ? "fixed · at its floor" : detail.pool?.feeLocked ? "locked" : "dynamic"}</b>
        </div>
        <div className="creator-fees-row">
          <span>Protocol share</span>
          <b>{pct(protocolPips)}{detail.pool?.feeLocked ? " · locked" : " · can only fall"}</b>
        </div>
        <div className="creator-fees-row">
          <span>Effective all-in</span>
          <b>{detail.live?.effectiveTotalFee ? pct(Number(detail.live.effectiveTotalFee)) : pct(detail.totalFeePips)}</b>
        </div>
        {detail.recipient && (
          <div className="creator-fees-row">
            <span>Fees go to</span>
            <b>
              <a href={`${EXPLORER}/address/${detail.recipient}`} target="_blank" rel="noreferrer">
                {shortAddr(detail.recipient)}
              </a>
              {splitRecipients ? " (splitter)" : ""}
            </b>
          </div>
        )}
        <div className="creator-fees-row"><span>Anti-snipe fee</span><b>{antiSnipe}</b></div>
        <div className="creator-fees-row"><span>Launch terms</span><b>{launchTerms}</b></div>
      </div>
    </div>
  );
}

type Props = {
  address: string;
  walletAddress: string;
  onConnect: () => void;
  getProvider: () => { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } | undefined;
};

export default function TokenDetail({ address, walletAddress, onConnect, getProvider }: Props) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [interval, setIntervalTf] = useState<Interval>("5m");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesLoading, setCandlesLoading] = useState(true);
  const [copied, setCopied] = useState(false);

  const [reloadTick, setReloadTick] = useState(0);
  const loadedAddress = useRef("");
  useEffect(() => {
    let cancelled = false;
    if (loadedAddress.current !== address.toLowerCase()) {
      loadedAddress.current = address.toLowerCase();
      window.scrollTo({ top: 0 });
      setDetail(null);
      setError("");
    }
    const load = async (initial: boolean) => {
      try {
        const res = await fetch(`${API}/api/tokens/${address.toLowerCase()}`);
        if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
        const d = (await res.json()) as Detail;
        if (!cancelled) { setDetail(d); setError(""); }
      } catch (err) {
        if (!cancelled && initial) setError(err instanceof Error ? err.message : "Could not load this token.");
      }
    };
    void load(true);
    // Keep stats + creator fees fresh; pause while the tab is hidden.
    // 5s poll so a just-launched token appears as soon as Montra indexes it.
    const poll = window.setInterval(() => { if (!document.hidden) void load(false); }, 5000);
    const onVisible = () => { if (!document.hidden) void load(false); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [address, reloadTick]);

  useEffect(() => {
    let cancelled = false;
    setCandlesLoading(true);
    (async () => {
      try {
        const res = await fetch(
          `${API}/api/tokens/${address.toLowerCase()}/candles?interval=${interval}&limit=240`
        );
        const d = res.ok ? await res.json() : { candles: [] };
        if (!cancelled) setCandles(Array.isArray(d.candles) ? d.candles : []);
      } catch {
        if (!cancelled) setCandles([]);
      } finally {
        if (!cancelled) setCandlesLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [address, interval]);

  const quoteSymbol = detail?.quote?.symbol ?? "HYPE";
  const price = num(detail?.price);
  const marketCapQuote = num(detail?.marketCap);
  const circTokens = price && marketCapQuote ? marketCapQuote / price : null;
  const supply = tokenAmount(detail?.supply);
  const burned = tokenAmount(detail?.burned);
  const feePct = detail?.totalFeePips !== undefined ? detail.totalFeePips / 10000 : null;
  const feesPaid = tokenAmount(detail?.stats?.creatorClaimed, detail?.quote?.decimals ?? 18);
  const rewards = tokenAmount(detail?.rewardsReceived, detail?.quote?.decimals ?? 18);
  const change = num(detail?.change24hPct);

  const notOfficial = detail
    ? shouldShowTraxNotOfficialBadge({
        address: detail.address,
        name: detail.name,
        symbol: detail.symbol,
        creator: detail.creator,
        launchedViaTrax: splitterLaunchedViaTrax(detail.splitter)
      })
    : false;
  const official = detail
    ? shouldShowTraxOfficialBadge({
        address: detail.address,
        name: detail.name,
        symbol: detail.symbol,
        creator: detail.creator
      })
    : false;
  const target: SwapTarget | null = detail
    ? {
        address: detail.address,
        symbol: detail.symbol ?? "?",
        name: detail.name,
        logo: detail.imageUrl,
        quoteSymbol,
        quoteAddress: detail.quote?.address,
        notOfficial
      }
    : null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch { /* clipboard unavailable */ }
  };

  if (error) {
    return (
      <section className="detail-section">
        <a className="detail-back" href="#markets"><ArrowLeft size={15} /> Back to Markets</a>
        <div className="launches-empty">
          <h3>Could not load this token.</h3>
          <p>{error} It may not be indexed by Montra yet — check again in a moment.</p>
        </div>
      </section>
    );
  }
  if (!detail) {
    return (
      <section className="detail-section">
        <a className="detail-back" href="#markets"><ArrowLeft size={15} /> Back to Markets</a>
        <div className="detail-skeleton" aria-label="Loading token">
          <span className="skeleton skeleton-line wide" />
          <span className="skeleton skeleton-line" />
          <span className="skeleton skeleton-line short" />
        </div>
      </section>
    );
  }

  const stats: { label: string; value: string; sub?: string; tone?: "up" | "down" }[] = [
    { label: "Price", value: usdPrice(num(detail.priceUsd)), sub: price !== null ? `${price.toPrecision(4)} ${quoteSymbol}` : undefined },
    {
      label: "24h",
      value: change === null ? "—" : `${change >= 0 ? "+" : ""}${change.toFixed(1)}%`,
      tone: change === null ? undefined : change >= 0 ? "up" : "down"
    },
    { label: "Market cap", value: compact(num(detail.marketCapUsd), "$"), sub: marketCapQuote !== null ? `${compact(marketCapQuote)} ${quoteSymbol}` : undefined },
    {
      label: "Vol. 24h",
      value: compact(num(detail.volume24hUsd), "$"),
      sub: detail.swaps !== undefined ? `${detail.swaps.toLocaleString("en-US")} trades all time` : undefined
    },
    { label: "Holders", value: detail.holders !== undefined ? detail.holders.toLocaleString("en-US") : "—" },
    { label: "Supply", value: compact(supply), sub: burned ? `${compact(burned)} burned` : undefined },
    {
      label: "Fee",
      value: feePct === null ? "—" : `${feePct.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`,
      sub: detail.recipientKind === "holders" ? "to holders" : detail.recipientKind ? "to a wallet" : undefined
    },
    {
      label: "Fees paid",
      value: feesPaid === null ? "—" : `${compact(feesPaid)} ${quoteSymbol}`,
      sub: rewards !== null ? `${compact(rewards)} ${quoteSymbol} to holders` : undefined
    }
  ];

  return (
    <section className="detail-section">
      <a className="detail-back" href="#markets"><ArrowLeft size={15} /> Back to Markets</a>
      <div className="detail-head">
        <div className="launch-avatar detail-avatar">
          {detail.imageUrl
            ? <img src={detail.imageUrl} alt={detail.symbol} onError={(e) => { e.currentTarget.style.display = "none"; }} />
            : (detail.symbol ?? "?").slice(0, 1)}
        </div>
        <div className="detail-title">
          <h2>{detail.name || "Unnamed token"} <span>${detail.symbol}</span>{official ? <OfficialBadge /> : notOfficial ? <NotOfficialBadge /> : null}</h2>
          <p>
            pair {quoteLogo(detail.quote?.address) && <img className="quote-logo" src={quoteLogo(detail.quote?.address)} alt="" />}
            {quoteSymbol}
            {detail.description ? ` · ${detail.description}` : ""}
          </p>
        </div>
        <div className="detail-head-actions">
          <button className="copy-ca" onClick={copy}>
            {copied ? <Check size={13} /> : <Copy size={13} />} {address.slice(0, 6)}…{address.slice(-4)}
          </button>
          <a className="detail-montra-link" href={`https://montramarkets.xyz/token/${address}`} target="_blank" rel="noreferrer">
            View on Montra <ArrowUpRight size={13} />
          </a>
        </div>
      </div>

      {notOfficial ? (
        <div className="not-official-warning" role="note">
          <ShieldAlert size={18} aria-hidden="true" />
          <span>
            <b>Not the official TRAX token.</b> This token uses the TRAX name
            but was not launched by the official TRAX deployer wallet. Always
            verify contract addresses from official TRAX channels before trading.
          </span>
        </div>
      ) : null}

      <div className="detail-layout">
        <div className="detail-main">
          <div className="detail-stats">
            {stats.map((s) => (
              <div className="detail-stat" key={s.label}>
                <span>{s.label}</span>
                <strong className={s.tone ? `detail-${s.tone}` : undefined}>{s.value}</strong>
                {s.sub && <small>{s.sub}</small>}
              </div>
            ))}
          </div>

          <div className="detail-chart-card">
            <div className="detail-chart-head">
              <div className="detail-chart-title">
                <span>Market cap</span>
                <strong>{compact(num(detail.marketCapUsd), "$")}</strong>
              </div>
              <div className="detail-tf" role="tablist" aria-label="Chart timeframe">
                {INTERVALS.map((tf) => (
                  <button
                    key={tf}
                    role="tab"
                    aria-selected={interval === tf}
                    className={interval === tf ? "detail-tf-btn active" : "detail-tf-btn"}
                    onClick={() => setIntervalTf(tf)}
                  >
                    {tf}
                  </button>
                ))}
              </div>
            </div>
            {candlesLoading
              ? <div className="detail-chart-empty">Loading candles…</div>
              : <CandleChart candles={candles} circTokens={circTokens} currentMcapUsd={num(detail.marketCapUsd)} />}
            <p className="config-message">
              Market cap in dollars at {quoteSymbol}'s price at the time, volume beneath, live from the trades as they happen.
            </p>
          </div>
          <ActivityTabs
            address={detail.address}
            quoteSymbol={quoteSymbol}
            quoteDecimals={detail.quote?.decimals ?? 18}
            quoteUsd={num(detail.quote?.usd)}
            tokenSymbol={detail.symbol ?? "Token"}
          />
          <MarketDataPanels detail={detail} />
        </div>

        <aside className="detail-trade">
          {target && (
            <SwapPanel
              key={address.toLowerCase()}
              walletAddress={walletAddress}
              onConnect={onConnect}
              getProvider={getProvider}
              initialTarget={target}
              embedded
              variant="detail"
            />
          )}
          <CreatorFeesCard
            detail={detail}
            walletAddress={walletAddress}
            onConnect={onConnect}
            getProvider={getProvider}
            onClaimed={() => setReloadTick((n) => n + 1)}
          />
        </aside>
      </div>
    </section>
  );
}
