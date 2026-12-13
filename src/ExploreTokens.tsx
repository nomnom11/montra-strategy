import { useEffect, useState } from "react";
import { ArrowDownUp, ArrowUpRight, Check, Copy, Flame, RefreshCw, Sparkles, Trophy } from "lucide-react";
import type { SwapTarget } from "./SwapPanel";
import { quoteLogo } from "./quoteLogos";

type ApiToken = {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  quote?: { symbol?: string; address?: string };
  marketCapUsd?: number;
  holders?: number;
  change24hPct?: number | null;
  launchedAt?: number;
};

type Tab = "new" | "mcap" | "trending";

const TABS: { id: Tab; label: string; icon: typeof Sparkles }[] = [
  { id: "new", label: "New", icon: Sparkles },
  { id: "mcap", label: "Top", icon: Trophy },
  { id: "trending", label: "Trending", icon: Flame }
];

const short = (addr: string) => `${addr.slice(0, 6)}…${addr.slice(-4)}`;
const usd = (n?: number) =>
  n === undefined || n === null || !Number.isFinite(n)
    ? "—"
    : n >= 1_000_000
      ? `$${(n / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}M`
      : n >= 1000
        ? `$${(n / 1000).toLocaleString("en-US", { maximumFractionDigits: 1 })}K`
        : `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
const ago = (ts?: number) => {
  if (!ts) return "";
  const mins = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
};

export default function ExploreTokens({ onSwap }: { onSwap?: (target: SwapTarget) => void }) {
  const [tab, setTab] = useState<Tab>("new");
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setLoading(true);
        setError("");
        let data: { tokens?: ApiToken[] } | null = null;
        let lastError = "";
        for (let attempt = 0; attempt < 3 && !data; attempt++) {
          try {
            const res = await fetch(
              `https://api.montramarkets.xyz/api/tokens?sort=${tab}&limit=12`
            );
            if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
            data = await res.json();
          } catch (err) {
            lastError = err instanceof Error ? err.message : "Network error.";
            if (attempt < 2) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          }
        }
        if (!data) throw new Error(lastError || "Could not load tokens.");
        if (!cancelled) setTokens(Array.isArray(data.tokens) ? data.tokens : []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load tokens.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [tab, reloadTick]);

  const copy = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(addr);
      window.setTimeout(() => setCopied(""), 1600);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <section className="explore-section" id="explore">
      <div className="section-heading">
        <div>
          <div className="eyebrow">EXPLORE MONTRA</div>
          <h2>New &amp; top tokens.</h2>
        </div>
        <p>Live from Montra: the newest launches, the biggest market caps, and what is trending right now.</p>
      </div>

      <div className="explore-tabs" role="tablist" aria-label="Token lists">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            className={tab === id ? "explore-tab active" : "explore-tab"}
            onClick={() => setTab(id)}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
        <button className="explore-refresh" onClick={() => setReloadTick((n) => n + 1)} aria-label="Refresh tokens">
          <RefreshCw size={15} className={loading ? "spin" : ""} />
        </button>
      </div>

      {loading ? (
        <div className="launches-grid" aria-label="Loading tokens">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div className="skeleton-card" key={i}>
              <span className="skeleton skeleton-avatar" />
              <span className="skeleton skeleton-line wide" />
              <span className="skeleton skeleton-line" />
              <span className="skeleton skeleton-line short" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="launches-empty">
          <h3>Could not load tokens.</h3>
          <p>{error} The Montra API may be busy — try again in a moment.</p>
          <button className="primary-button" onClick={() => setReloadTick((n) => n + 1)}>Try again</button>
        </div>
      ) : tokens.length === 0 ? (
        <div className="launches-empty">
          <h3>Nothing here yet.</h3>
          <p>No tokens came back for this list. Check again in a moment, or be the first to launch one.</p>
          <button className="primary-button" onClick={() => setReloadTick((n) => n + 1)}>Refresh</button>
        </div>
      ) : (
        <div className="launches-grid">
          {tokens.map((t, i) => (
            <article className="launch-card clickable" key={t.address} onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a")) window.location.hash = `token/${t.address}`; }}>
              <div className="launch-card-top">
                {tab === "mcap" && <span className="rank-badge">#{i + 1}</span>}
                <div className="launch-avatar">
                  {t.imageUrl ? <img src={t.imageUrl} alt={t.symbol} loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : Array.from(t.symbol || "?")[0]}
                </div>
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
                <span>Holders <b>{typeof t.holders === "number" && Number.isFinite(t.holders) ? t.holders.toLocaleString("en-US") : "—"}</b></span>
                {t.launchedAt ? <span>{ago(t.launchedAt)}</span> : null}
              </div>
              <div className="launch-card-actions">
                <button className="copy-ca" onClick={() => copy(t.address)}>
                  {copied === t.address ? <Check size={13} /> : <Copy size={13} />} {short(t.address)}
                </button>
                <button
                  className="swap-card-button"
                  onClick={() => onSwap?.({
                    address: t.address, symbol: t.symbol, name: t.name, logo: t.imageUrl,
                    quoteSymbol: t.quote?.symbol, quoteAddress: t.quote?.address
                  })}
                >
                  <ArrowDownUp size={13} /> Swap
                </button>
                <a href={`https://montramarkets.xyz/token/${t.address}`} target="_blank" rel="noreferrer">
                  View on Montra <ArrowUpRight size={13} />
                </a>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
