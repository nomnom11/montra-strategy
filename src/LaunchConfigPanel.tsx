import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import type { LaunchChoice } from "./LaunchPreflight";
import { quoteLogo } from "./quoteLogos";

// Montra switched launches to launchWith(params, choice) on 12 Dec 2026:
// config rows are disabled, the quote is named in the choice and must be a
// listed quote with live offers in the terms book. Offers come from the
// Montra API; the book re-checks them on-chain at preflight/launch time.
const API = "https://api.montramarkets.xyz";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const ZERO_HASH = ("0x" + "0".repeat(64)) as `0x${string}`;

const SUPPORTED_QUOTES: { address: string; symbol: string }[] = [
  { address: ZERO_ADDRESS, symbol: "HYPE" },
  { address: "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0", symbol: "KNTQ" },
  { address: "0x11265018bF2d5a99fb71EFaE73aD670203C1dF44", symbol: "wNVDAx" },
  { address: "0xC4be5f25DFaA81ed188dB01fEE37e2ED4163C8D5", symbol: "xyz:NVDA3L" },
  { address: "0x8264c91CedFE6CC078116083d5a3e198c16B1898", symbol: "EQSPCX" },
  { address: "0x7559191F12413d122493Fe43dE6d0B4544C6579F", symbol: "EQTSLA" },
  { address: "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac", symbol: "BLOB" },
  { address: "0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d", symbol: "LiquidV" },
  { address: "0x6d1523348ad84210ee51d08676618ff5dd2b2819", symbol: "UNSEEN" },
  { address: "0x5ebd8efb0ff0387702365ec0baccda20621f54eb", symbol: "YTR" },
  { address: "0x32193afd14c53f12c45a4c04eca9f7ba98e3ec71", symbol: "EACCAT" },
  { address: "0xd662d66ec991a3eae4ecbda34327264c53d4cf38", symbol: "CHAMELEON" },
  { address: "0xAdC16e7276F7592F9D5D8c1F932727883cE42676", symbol: "INT" },
  { address: "0xe9c952cd198ff412113a465d34ff2c233f6f4ca1", symbol: "NUM" }
];

type Offer = {
  tier: number;
  window: number;
  shape: number;
  baseSupply: string;
  openTick: number;
};

type ConfigOption = {
  key: string;
  symbol: string;
  quoteAddress: string;
  baseSupply: bigint;
  totalFeePips: bigint;
  totalFeeMinPips: number;
  protocolFeePips: number;
  lpFeePips: number;
  windowSeconds: number;
  choice: LaunchChoice;
};

export type LaunchConfigSummary = {
  supply: string;
  fee: string;
  quote: string;
  baseSupply: bigint;
  totalFeePips: bigint;
  quoteAddress: string;
  windowLabel: string;
  choice: LaunchChoice;
};

type Props = {
  onSelectionChange: (config: LaunchConfigSummary | null) => void;
};

const windowLabel = (seconds: number) =>
  seconds === 0 ? "None" : seconds < 60 ? `${seconds}s` : `${seconds / 60}m`;

export default function LaunchConfigPanel({ onSelectionChange }: Props) {
  const [configs, setConfigs] = useState<ConfigOption[]>([]);
  const [selectedQuote, setSelectedQuote] = useState("HYPE");
  const [selectedTier, setSelectedTier] = useState(0);
  const [antiSnipeOn, setAntiSnipeOn] = useState(false);
  const [selectedWindowSeconds, setSelectedWindowSeconds] = useState(30);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadConfigs() {
      try {
        setLoading(true);
        setError("");

        const configRes = await fetch(`${API}/api/config`);
        if (!configRes.ok) throw new Error("Montra API config request failed.");
        const { menu } = await configRes.json();
        const tierInfo = new Map<number, { totalFeePips: number; totalFeeMinPips: number; protocolFeePips: number; lpFeePips: number }>(
          (menu.tiers ?? []).map((t: { id: number; totalFeePips: number; totalFeeMinPips: number; protocolFeePips: number; lpFeePips: number }) => [t.id, t])
        );
        const windowSeconds = new Map<number, number>(
          (menu.windows ?? []).map((w: { id: number; length: number }) => [w.id, w.length])
        );

        const perQuote = await Promise.all(
          SUPPORTED_QUOTES.map(async ({ address, symbol }) => {
            try {
              const res = await fetch(`${API}/api/quotes/${address}`);
              if (!res.ok) return [];
              const pair = await res.json();
              if (!pair.listed || !Array.isArray(pair.offers)) return [];
              return (pair.offers as Offer[])
                .filter((offer) => tierInfo.has(offer.tier) && windowSeconds.has(offer.window))
                .map((offer): ConfigOption => ({
                  key: `${address.toLowerCase()}|${offer.tier}|${offer.window}`,
                  symbol,
                  quoteAddress: address,
                  baseSupply: BigInt(offer.baseSupply),
                  totalFeePips: BigInt((tierInfo.get(offer.tier) as { totalFeePips: number }).totalFeePips),
                  totalFeeMinPips: (tierInfo.get(offer.tier) as { totalFeeMinPips: number }).totalFeeMinPips,
                  protocolFeePips: (tierInfo.get(offer.tier) as { protocolFeePips: number }).protocolFeePips,
                  lpFeePips: (tierInfo.get(offer.tier) as { lpFeePips: number }).lpFeePips,
                  windowSeconds: windowSeconds.get(offer.window) as number,
                  choice: {
                    quote: address as LaunchChoice["quote"],
                    epoch: menu.epoch,
                    shape: offer.shape,
                    tier: offer.tier,
                    window: offer.window,
                    openTick: offer.openTick,
                    slackTicks: 200,
                    ext: ZERO_HASH
                  }
                }));
            } catch {
              return [];
            }
          })
        );

        const active = perQuote
          .flat()
          .sort((a, b) => {
            const rank = (symbol: string) => (symbol === "HYPE" ? 0 : 1);
            return (
              rank(a.symbol) - rank(b.symbol) ||
              a.symbol.localeCompare(b.symbol) ||
              Number(a.totalFeePips - b.totalFeePips) ||
              a.windowSeconds - b.windowSeconds
            );
          });

        if (!cancelled) {
          setConfigs(active);
          if (!active.length) setError("No active launch configurations found.");
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not load Montra configurations.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadConfigs();
    return () => { cancelled = true; };
  }, []);

  const quotes = [...new Set(configs.map((cfg) => cfg.symbol))];
  const quoteConfigs = configs.filter((cfg) => cfg.symbol === selectedQuote);
  const tiers = [...new Map(quoteConfigs.map((cfg) => [cfg.choice.tier, cfg])).values()]
    .sort((a, b) => Number(a.totalFeePips - b.totalFeePips));
  const windows = [...new Set(quoteConfigs.map((cfg) => cfg.windowSeconds))]
    .filter((w) => w > 0)
    .sort((a, b) => a - b);
  const effectiveTier = tiers.some((t) => t.choice.tier === selectedTier)
    ? selectedTier
    : tiers[0]?.choice.tier;
  const effectiveWindow = antiSnipeOn
    ? (windows.includes(selectedWindowSeconds) ? selectedWindowSeconds : windows[0] ?? 0)
    : 0;
  const selected = quoteConfigs.find(
    (cfg) => cfg.choice.tier === effectiveTier && cfg.windowSeconds === effectiveWindow
  );
  useEffect(() => {
    if (!selected) {
      onSelectionChange(null);
      return;
    }

    onSelectionChange({
      supply: Number(formatUnits(selected.baseSupply, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 }),
      fee: `${(Number(selected.totalFeePips) / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`,
      quote: selected.symbol,
      baseSupply: selected.baseSupply,
      totalFeePips: selected.totalFeePips,
      quoteAddress: selected.quoteAddress,
      windowLabel: windowLabel(selected.windowSeconds),
      choice: selected.choice
    });
  }, [selected, onSelectionChange]);

  const supply = selected
    ? Number(formatUnits(selected.baseSupply, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 })
    : "—";
  const fee = selected
    ? `${(Number(selected.totalFeePips) / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`
    : "—";
  const quote = selected ? selected.symbol : "—";
  const antiSnipe = selected ? windowLabel(selected.windowSeconds) : "—";

  return (
    <div className="launch-config-panel">
      <div className="config-panel-heading">
        <span className="config-panel-title">Pair &amp; terms <span className="optional">Live from Montra</span></span>
        <span className="config-live"><i /> LIVE TERMS</span>
      </div>
      {loading ? (
        <div className="skeleton-stack" aria-label="Loading launch terms">
          <span className="skeleton skeleton-line wide" />
          <span className="skeleton skeleton-block" />
          <span className="skeleton skeleton-line" />
        </div>
      ) : error ? (
        <p className="config-message config-error">{error}</p>
      ) : (
        <>
          <div className="config-group">
            <span className="config-group-label">Quote asset</span>
            <div className="segmented wrap">
              {quotes.map((symbol) => {
                const addr = SUPPORTED_QUOTES.find((q) => q.symbol === symbol)?.address;
                const logo = quoteLogo(addr);
                return (
                  <button
                    key={symbol}
                    type="button"
                    className={symbol === selectedQuote ? "segment active" : "segment"}
                    onClick={() => setSelectedQuote(symbol)}
                  >
                    {logo ? <img className="segment-logo" src={logo} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : null}
                    {symbol}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="config-group">
            <span className="config-group-label">Fee tier</span>
            <div className="segmented">
              {tiers.map((t) => (
                <button
                  key={t.choice.tier}
                  type="button"
                  className={t.choice.tier === effectiveTier ? "segment active" : "segment"}
                  onClick={() => setSelectedTier(t.choice.tier)}
                >
                  {Number(t.totalFeePips) / 10000}%
                </button>
              ))}
            </div>
            {selected && (
              <div className="fee-split">
                <span>Each trade</span>
                <b>{((Number(selected.totalFeePips) - selected.protocolFeePips) / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}% to holders, {(selected.protocolFeePips / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}% to Montra</b>
                <span>Once grown</span>
                <b>{((selected.totalFeeMinPips - selected.protocolFeePips - selected.lpFeePips) / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}% to holders, {(selected.lpFeePips / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}% to liquidity</b>
                <span>Platform</span>
                <b>10% of creator fees goes to montra-strategy, 90% stays with you</b>
                <span>Liquidity</span>
                <b>Anyone may add more; the launch liquidity is locked for good</b>
              </div>
            )}
          </div>

          <div className="config-group">
            <div className="antisnipe-head">
              <span className="config-group-label big">Anti-snipe <small>Optional</small></span>
              <div className="segmented small">
                <button type="button" className={!antiSnipeOn ? "segment active" : "segment"} onClick={() => setAntiSnipeOn(false)}>Off</button>
                <button type="button" className={antiSnipeOn ? "segment active" : "segment"} onClick={() => setAntiSnipeOn(true)}>On</button>
              </div>
            </div>
            <p className="config-message">
              Charge buys more just after launch. Buys pay a high rate that falls to your fee
              per trade. Sales never pay it, and neither does your first buy. The extra goes to holders.
            </p>
            {antiSnipeOn && (
              <div className="segmented wrap">
                {windows.map((w) => (
                  <button
                    key={w}
                    type="button"
                    className={w === effectiveWindow ? "segment active" : "segment"}
                    onClick={() => setSelectedWindowSeconds(w)}
                  >
                    {windowLabel(w)}
                  </button>
                ))}
              </div>
            )}
          </div>

          {selected && (
            <div className="config-details">
              <span><small>BASE SUPPLY</small><b>{supply}</b></span>
              <span><small>TOTAL FEE</small><b>{fee}</b></span>
              <span><small>QUOTE ASSET</small><b>{quote}</b></span>
              <span><small>ANTI-SNIPE</small><b>{antiSnipe}</b></span>
            </div>
          )}
          <p className="config-message">Terms are re-checked on-chain and simulated before your wallet is asked to confirm.</p>
        </>
      )}
    </div>
  );
}
