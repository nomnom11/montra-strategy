import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Check, Copy } from "lucide-react";
import SwapPanel, { type SwapTarget } from "./SwapPanel";
import { quoteLogo } from "./quoteLogos";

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
  stats?: { creatorClaimed?: string; creatorFees?: string; buys?: number; sells?: number };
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
          <div className="detail-table-wrap">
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
          </div>
        )
      ) : tab === "holders" ? (
        holders.length === 0 ? (
          <div className="detail-activity-empty">No holder data yet for this token.</div>
        ) : (
          <div className="detail-table-wrap">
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
          </div>
        )
      ) : fees.length === 0 ? (
        <div className="detail-activity-empty">
          No fee distributions yet. Fees paid to a wallet are claimed from the Claim fees page;
          holder-fee tokens show each distribution here as it happens.
        </div>
      ) : (
        <div className="detail-table-wrap">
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
        </div>
      )}

      {!loading && !failed &&
        ((tab === "trades" && trades.length >= 30) ||
          (tab === "holders" && holders.length >= 50 && (holderMeta.count ?? 0) > holders.length) ||
          (tab === "fees" && fees.length >= 30)) && (
          <button className="detail-load-more" onClick={loadMore} disabled={moreLoading}>
            {moreLoading ? "Loading…" : "Load more"}
          </button>
        )}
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

  useEffect(() => {
    window.scrollTo({ top: 0 });
    let cancelled = false;
    setDetail(null);
    setError("");
    (async () => {
      try {
        const res = await fetch(`${API}/api/tokens/${address.toLowerCase()}`);
        if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
        const d = (await res.json()) as Detail;
        if (!cancelled) setDetail(d);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load this token.");
      }
    })();
    return () => { cancelled = true; };
  }, [address]);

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

  const target: SwapTarget | null = detail
    ? {
        address: detail.address,
        symbol: detail.symbol ?? "?",
        name: detail.name,
        logo: detail.imageUrl,
        quoteSymbol,
        quoteAddress: detail.quote?.address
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
          <h2>{detail.name || "Unnamed token"} <span>${detail.symbol}</span></h2>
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
        </aside>
      </div>
    </section>
  );
}
