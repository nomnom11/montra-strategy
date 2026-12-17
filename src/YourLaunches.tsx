import { useEffect, useState } from "react";
import { ArrowDownUp, ArrowUpRight, Check, Copy, Rocket, Wallet } from "lucide-react";
import type { SwapTarget } from "./SwapPanel";
import { quoteLogo } from "./quoteLogos";
import {
  NotOfficialBadge,
  OfficialBadge,
  isOfficialTraxToken,
  shouldShowTraxNotOfficialBadge,
  useTraxNotOfficialBadges
} from "./traxBadge";

export type LocalLaunch = {
  token: string;
  tx: string;
  name: string;
  symbol: string;
  quote: string;
  creator?: string;
  image?: string;
  at: number;
};

type ApiToken = {
  address: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  quote?: { symbol?: string; address?: string };
  marketCapUsd?: number;
  holders?: number;
  launchedAt?: number;
  recipientKind?: string;
  creator?: string;
};

type Props = {
  walletAddress: string;
  localLaunches: LocalLaunch[];
  refreshKey: string;
  onConnect: () => void;
  onMigrateLaunch?: (token: string, creator: string) => void;
  onSwap?: (target: SwapTarget) => void;
};

const imageSrc = (uri?: string) =>
  !uri ? undefined : uri.startsWith("ipfs://") ? `https://ipfs.io/ipfs/${uri.slice(7)}` : uri;

const short = (addr: string) => `${addr.slice(0, 6)}…${addr.slice(-4)}`;
const usd = (n?: number) =>
  n === undefined || n === null || !Number.isFinite(n)
    ? "—"
    : n >= 1000
      ? `$${n.toLocaleString("en-US", { maximumFractionDigits: 0 })}`
      : `$${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

export default function YourLaunches({ walletAddress, localLaunches, refreshKey, onConnect, onMigrateLaunch, onSwap }: Props) {
  const [tokens, setTokens] = useState<ApiToken[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [resolvedCreators, setResolvedCreators] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!walletAddress) {
      setTokens([]);
      return;
    }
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
              `https://api.montramarkets.xyz/api/tokens?creator=${walletAddress.toLowerCase()}&limit=50`
            );
            if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
            data = await res.json();
          } catch (err) {
            lastError = err instanceof Error ? err.message : "Network error.";
            if (attempt < 2) await new Promise((r) => setTimeout(r, 1200 * (attempt + 1)));
          }
        }
        if (!data) throw new Error(lastError || "Could not load your tokens.");
        if (!cancelled) setTokens(Array.isArray(data.tokens) ? data.tokens : []);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load your tokens.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [walletAddress, refreshKey, reloadTick]);

  // Old local records have no creator: resolve it from the Montra API once,
  // persist it via onMigrateLaunch, and never show another wallet's tokens.
  useEffect(() => {
    if (!walletAddress) return;
    const unknown = localLaunches.filter((l) => !l.creator && !(l.token.toLowerCase() in resolvedCreators));
    if (!unknown.length) return;
    let cancelled = false;
    (async () => {
      for (const l of unknown) {
        try {
          const res = await fetch(`https://api.montramarkets.xyz/api/tokens/${l.token.toLowerCase()}`);
          const data = res.ok ? await res.json() : null;
          const creator = typeof data?.creator === "string" ? data.creator : "";
          if (cancelled) return;
          setResolvedCreators((prev) => ({ ...prev, [l.token.toLowerCase()]: creator }));
          if (creator) onMigrateLaunch?.(l.token, creator);
        } catch {
          if (!cancelled) setResolvedCreators((prev) => ({ ...prev, [l.token.toLowerCase()]: "" }));
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletAddress, localLaunches]);

  const apiAddresses = new Set(tokens.map((t) => t.address.toLowerCase()));
  const mine = localLaunches.filter((l) => {
    const creator = l.creator || resolvedCreators[l.token.toLowerCase()] || "";
    return creator && walletAddress && creator.toLowerCase() === walletAddress.toLowerCase();
  });
  const pending = mine.filter((l) => !apiAddresses.has(l.token.toLowerCase()));

  // While any launch is still INDEXING, re-check the API so the card flips
  // to LIVE (logo/mcap/holders) as soon as Montra indexes it.
  useEffect(() => {
    if (!walletAddress || pending.length === 0) return;
    const id = window.setInterval(() => setReloadTick((n) => n + 1), 20000);
    return () => window.clearInterval(id);
  }, [walletAddress, pending.length]);
  const total = tokens.length + pending.length;
  // Not official badge for TRAX-named tokens launched through this site:
  // local records are launches made here by definition; indexed tokens are
  // verified against the platform fee split.
  const notOfficialBadges = useTraxNotOfficialBadges(tokens);
  const localLaunchAddresses = new Set(mine.map((l) => l.token.toLowerCase()));
  const isNotOfficial = (t: ApiToken) =>
    shouldShowTraxNotOfficialBadge({
      address: t.address,
      name: t.name,
      symbol: t.symbol,
      creator: t.creator,
      launchedViaTrax:
        notOfficialBadges.has(t.address.toLowerCase()) ||
        localLaunchAddresses.has(t.address.toLowerCase())
    });

  const copy = async (addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopied(addr);
      window.setTimeout(() => setCopied(""), 1600);
    } catch { /* clipboard unavailable */ }
  };

  return (
    <section className="launches-section" id="your-launches">
      <div className="section-heading">
        <div>
          <div className="eyebrow">YOUR LAUNCHES</div>
          <h2>Tokens you deployed.</h2>
        </div>
        <p>
          Every token launched from your connected wallet, read live from Montra.
          New launches appear here as soon as they are indexed.
        </p>
      </div>

      {!walletAddress ? (
        <div className="launches-empty">
          <div className="empty-icon"><Wallet size={22} /></div>
          <h3>Connect your wallet to see your tokens.</h3>
          <p>Your deployed tokens are listed by creator wallet, straight from the Montra API.</p>
          <button className="primary-button" onClick={onConnect}>Connect wallet</button>
        </div>
      ) : loading && total === 0 ? (
        <div className="launches-grid" aria-label="Loading your tokens">
          {[0, 1, 2].map((i) => (
            <div className="skeleton-card" key={i}>
              <span className="skeleton skeleton-avatar" />
              <span className="skeleton skeleton-line wide" />
              <span className="skeleton skeleton-line" />
              <span className="skeleton skeleton-line short" />
            </div>
          ))}
        </div>
      ) : error && total === 0 ? (
        <div className="launches-empty">
          <h3>Could not load your tokens.</h3>
          <p>{error} The Montra API may be busy — try again in a moment.</p>
          <button className="primary-button" onClick={() => setReloadTick((n) => n + 1)}>Try again</button>
        </div>
      ) : total === 0 ? (
        <div className="launches-empty">
          <div className="empty-icon"><Rocket size={22} /></div>
          <h3>No tokens from this wallet yet.</h3>
          <p>Launch your first token above and it will show up here.</p>
        </div>
      ) : (
        <div className="launches-grid">
          {pending.map((l) => (
            <article className="launch-card clickable" key={l.token} onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a")) window.location.hash = `token/${l.token}`; }}>
              <div className="launch-card-top">
                <div className="launch-avatar">
                  {imageSrc(l.image) ? <img src={imageSrc(l.image)} alt={l.symbol} loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : Array.from(l.symbol || "?")[0]}
                </div>
                <div className="launch-card-title">
                  <strong>{l.name || "Unnamed token"}</strong>
                  <span>${l.symbol} · pair {l.quote}{isOfficialTraxToken(l.token) ? <> <OfficialBadge compact /></> : shouldShowTraxNotOfficialBadge({ address: l.token, name: l.name, symbol: l.symbol, creator: l.creator || walletAddress, launchedViaTrax: true }) ? <> <NotOfficialBadge compact /></> : null}</span>
                </div>
                <span className="launch-badge indexing">INDEXING</span>
              </div>
              <div className="launch-card-meta">
                <span>Just launched from this site · waiting for Montra index</span>
              </div>
              <div className="launch-card-actions">
                <button className="copy-ca" onClick={() => copy(l.token)}>
                  {copied === l.token ? <Check size={13} /> : <Copy size={13} />} {short(l.token)}
                </button>
                <button
                  className="swap-card-button"
                  onClick={() => onSwap?.({
                    address: l.token, symbol: l.symbol, name: l.name,
                    logo: imageSrc(l.image), quoteSymbol: l.quote,
                    notOfficial: shouldShowTraxNotOfficialBadge({ address: l.token, name: l.name, symbol: l.symbol, creator: l.creator || walletAddress, launchedViaTrax: true })
                  })}
                >
                  <ArrowDownUp size={13} /> Swap
                </button>
                <a href={`https://montramarkets.xyz/token/${l.token}`} target="_blank" rel="noreferrer">
                  View on Montra <ArrowUpRight size={13} />
                </a>
              </div>
            </article>
          ))}
          {tokens.map((t) => (
            <article className="launch-card clickable" key={t.address} onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a")) window.location.hash = `token/${t.address}`; }}>
              <div className="launch-card-top">
                <div className="launch-avatar">
                  {t.imageUrl ? <img src={t.imageUrl} alt={t.symbol} loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : Array.from(t.symbol || "?")[0]}
                </div>
                <div className="launch-card-title">
                  <strong>{t.name || "Unnamed token"}</strong>
                  <span>${t.symbol} · pair {quoteLogo(t.quote?.address) ? <img className="quote-logo" src={quoteLogo(t.quote?.address)} alt="" /> : null}{t.quote?.symbol ?? "HYPE"}{isOfficialTraxToken(t.address) ? <> <OfficialBadge compact /></> : isNotOfficial(t) ? <> <NotOfficialBadge compact /></> : null}</span>
                </div>
                <span className="launch-badge">LIVE</span>
              </div>
              <div className="launch-card-meta">
                <span>Market cap <b>{usd(t.marketCapUsd)}</b></span>
                <span>Holders <b>{typeof t.holders === "number" && Number.isFinite(t.holders) ? t.holders.toLocaleString("en-US") : "—"}</b></span>
                {t.launchedAt ? (
                  <span>{new Date(t.launchedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
                ) : null}
              </div>
              <div className="launch-card-actions">
                <button className="copy-ca" onClick={() => copy(t.address)}>
                  {copied === t.address ? <Check size={13} /> : <Copy size={13} />} {short(t.address)}
                </button>
                <button
                  className="swap-card-button"
                  onClick={() => onSwap?.({
                    address: t.address, symbol: t.symbol, name: t.name, logo: t.imageUrl,
                    quoteSymbol: t.quote?.symbol, quoteAddress: t.quote?.address,
                    notOfficial: isNotOfficial(t)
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
