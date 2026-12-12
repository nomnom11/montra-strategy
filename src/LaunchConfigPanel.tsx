import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import type { LaunchChoice } from "./LaunchPreflight";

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
  { address: "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac", symbol: "BLOB" }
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
  const [selectedKey, setSelectedKey] = useState("");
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
        const tierFee = new Map<number, number>(
          (menu.tiers ?? []).map((t: { id: number; totalFeePips: number }) => [t.id, t.totalFeePips])
        );
        const windowSeconds = new Map<number, number>(
          (menu.windows ?? []).map((w: { id: number; seconds: number }) => [w.id, w.seconds])
        );

        const perQuote = await Promise.all(
          SUPPORTED_QUOTES.map(async ({ address, symbol }) => {
            try {
              const res = await fetch(`${API}/api/quotes/${address}`);
              if (!res.ok) return [];
              const pair = await res.json();
              if (!pair.listed || !Array.isArray(pair.offers)) return [];
              return (pair.offers as Offer[])
                .filter((offer) => tierFee.has(offer.tier) && windowSeconds.has(offer.window))
                .map((offer): ConfigOption => ({
                  key: `${address.toLowerCase()}|${offer.tier}|${offer.window}`,
                  symbol,
                  quoteAddress: address,
                  baseSupply: BigInt(offer.baseSupply),
                  totalFeePips: BigInt(tierFee.get(offer.tier) as number),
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
          setSelectedKey(active.length ? active[0].key : "");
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

  const selected = configs.find((cfg) => cfg.key === selectedKey);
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
        <label htmlFor="montra-config">Launch configuration <span className="optional">Live from Montra</span></label>
        <span className="config-live"><i /> READ ONLY</span>
      </div>
      {loading ? (
        <p className="config-message">Loading active configurations from Montra…</p>
      ) : error ? (
        <p className="config-message config-error">{error}</p>
      ) : (
        <>
          <select id="montra-config" value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)}>
            {[...new Set(configs.map((cfg) => cfg.symbol))].map((symbol) => (
              <optgroup key={symbol} label={symbol}>
                {configs.filter((cfg) => cfg.symbol === symbol).map((cfg) => (
                  <option key={cfg.key} value={cfg.key}>
                    {symbol} · {Number(cfg.totalFeePips) / 10000}% fee · anti-snipe {windowLabel(cfg.windowSeconds)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {selected && (
            <div className="config-details">
              <span><small>BASE SUPPLY</small><b>{supply}</b></span>
              <span><small>TOTAL FEE</small><b>{fee}</b></span>
              <span><small>QUOTE ASSET</small><b>{quote}</b></span>
              <span><small>ANTI-SNIPE</small><b>{antiSnipe}</b></span>
            </div>
          )}
          <p className="config-message">Configuration is read-only. No transaction will be sent.</p>
        </>
      )}
    </div>
  );
}
