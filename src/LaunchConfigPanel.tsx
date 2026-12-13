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

export const SUPPORTED_QUOTES: { address: string; symbol: string; category: string }[] = [
  { address: ZERO_ADDRESS, symbol: "HYPE", category: "Crypto & Elysium" },
  { address: "0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0", symbol: "KNTQ", category: "Crypto & Elysium" },
  { address: "0x11265018bf2d5a99fb71efae73ad670203c1df44", symbol: "wNVDAx", category: "Stocks" },
  { address: "0x437c847644ff22cbcf0ea56896aa25504aad93b4", symbol: "wSPYx", category: "Stocks" },
  { address: "0x7559191f12413d122493fe43de6d0b4544c6579f", symbol: "EQTSLA", category: "Stocks" },
  { address: "0x8264c91cedfe6cc078116083d5a3e198c16b1898", symbol: "EQSPCX", category: "Stocks" },
  { address: "0x9039ebd84ee2a0e198eb265e692390762995872c", symbol: "wQQQx", category: "Stocks" },
  { address: "0xc4be5f25dfaa81ed188db01fee37e2ed4163c8d5", symbol: "xyz:NVDA3L", category: "Stocks" },
  { address: "0xc03449cd7633b2fbe33c3b9ab49e7420f32b0b83", symbol: "xyz:ANT3L", category: "Stocks" },
  { address: "0x529f5b123d6782f0a09f59587bc87d86adc65652", symbol: "EQANT", category: "Stocks" },
  { address: "0x063f7cc5339f92a5fd7baf3d22233044fda1f327", symbol: "MONTRA", category: "Launched on Montra" },
  { address: "0x248888d396a546a69a188f3deb476964e581e9d0", symbol: "kHYPE", category: "Crypto & Elysium" },
  { address: "0x6b248cc3b33f9ca98bfe64fa2f46e18379c0caa4", symbol: "ELON", category: "Composites" },
  { address: "0x78688be7f30a2c57614ea3ac62ad48bcc8c69806", symbol: "BEDROCK", category: "Composites" },
  { address: "0x78dcc3cd151357faf207bdc126bef46ef5d01df1", symbol: "COMPUTE", category: "Composites" },
  { address: "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65", symbol: "USDC", category: "Stablecoin" },
  { address: "0xc76051ec06d24f434d8cca2929c90af32fee3a66", symbol: "MEGACAP", category: "Composites" },
  { address: "0xe9c29585eae4b9a55b02a9605aea892b40d972e8", symbol: "UBTC", category: "Crypto & Elysium" },
  { address: "0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d", symbol: "LiquidV", category: "Launched on Montra" },
  { address: "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac", symbol: "BLOB", category: "Launched on Montra" },
  { address: "0x6d1523348ad84210ee51d08676618ff5dd2b2819", symbol: "UNSEEN", category: "Launched on Montra" },
  { address: "0x5ebd8efb0ff0387702365ec0baccda20621f54eb", symbol: "YTR", category: "Launched on Montra" },
  { address: "0xe9c952cd198ff412113a465d34ff2c233f6f4ca1", symbol: "NUM", category: "Launched on Montra" },
  { address: "0x32193afd14c53f12c45a4c04eca9f7ba98e3ec71", symbol: "EACCAT", category: "Launched on Montra" },
  { address: "0x21436b58f67724025a53c396f796dcd50c6d4f44", symbol: "PORTED", category: "Launched on Montra" },
  { address: "0xd662d66ec991a3eae4ecbda34327264c53d4cf38", symbol: "CHAMELEON", category: "Launched on Montra" },
  { address: "0x85854e22a602fff395240d0739d42e51f542018a", symbol: "EQMU", category: "Stocks" },
  { address: "0x649607c1d577d9c963e978cbcc7734c16b2320e7", symbol: "SOLVE", category: "Launched on Montra" },
  { address: "0x74f811f35134d73221e5491135e4c8f963316953", symbol: "AGI", category: "Launched on Montra" },
  { address: "0x5ceff5c7316067b81b537a9ae011d6882f0a558a", symbol: "EQNVDA", category: "Stocks" },
  { address: "0xacc8303c19a7d686339304405e0519fc14f90b87", symbol: "EQSPY", category: "Stocks" },
  { address: "0x6c4a8a4712c8deb7d14b97a35c6e96d2e83ae1b7", symbol: "EQQQQ", category: "Stocks" },
  { address: "0x6a62e27ea23a933990e3b444cc23809314e9991b", symbol: "EQMETA", category: "Stocks" },
  { address: "0x60f8bf68d4b85cb9079fe68742edad328d35f004", symbol: "EQAAPL", category: "Stocks" },
  { address: "0xa98485140bc6d87c74b5fd59d11f086221cef0bc", symbol: "EQAMZN", category: "Stocks" },
  { address: "0x3adb8e7a4eda0a1581b59aa168aa5dbcb2880f51", symbol: "EQGOOG", category: "Stocks" },
  { address: "0x05a297057bc92cea0259d87901a65284e2e32026", symbol: "EQMSFT", category: "Stocks" },
  { address: "0xbc1f4daabab87ceee6f9c96eefcd8134bdda9583", symbol: "AIB", category: "Composites" },
  { address: "0xce59a78cc1646401d7ca95581f9b3bb2d32acb0f", symbol: "Anon", category: "Crypto & Elysium" },
  { address: "0xc967a6f64684f663e2df6a43b5a1746b2b582f8e", symbol: "NEST", category: "Crypto & Elysium" },
  { address: "0xc445bd967aa6a9223a72039fb4de8b45bd35b091", symbol: "Montq", category: "Composites" },
  { address: "0x3682cd0953f5447b0d130e647efff6159118985f", symbol: "HOPE", category: "Composites" },
  { address: "0x0f79931689af199e7cf868ed1107bba2c83c68f7", symbol: "VOLTA", category: "Crypto & Elysium" },
  { address: "0x455dd9857dfc2cd599da185be0203ba8bb456603", symbol: "wSKHYx", category: "Stocks" },
  { address: "0x5a4e29bffc1475b61cde0034181edbfde1983ddd", symbol: "MM", category: "Composites" },
  { address: "0x5d37c1a8ece18045eff2ac8ea1ad6d14a3ec812d", symbol: "AI", category: "Composites" },
  { address: "0xd4012d8b8095345cf3a83a7c118bbcf58f617079", symbol: "wMUx", category: "Stocks" },
  { address: "0xe792555c82f3992d33311c6f81ac27d6f0b44384", symbol: "KALOS", category: "Crypto & Elysium" },
  { address: "0x46b131573ca7c2674b652bbeb7fc16d530396aec", symbol: "PURR", category: "Crypto & Elysium" },
  { address: "0x7a66a75fe41bc26867c17fe1bc7d1c076ebd4ecd", symbol: "UETH", category: "Crypto & Elysium" },
  { address: "0xd78ec40ac7412069ca0f223413c7e5e1d18f4315", symbol: "USOL", category: "Crypto & Elysium" },
  { address: "0x24753e9e8e4448a84985f2400e55dd0d64153b86", symbol: "CATBAL", category: "Crypto & Elysium" },
  { address: "0x814ac1e6364692dcdc703e7b99e3dfa75d925d13", symbol: "JEFF", category: "Crypto & Elysium" },
  { address: "0xadc16e7276f7592f9d5d8c1f932727883ce42676", symbol: "INT", category: "Crypto & Elysium" }
];

const QUOTE_CATEGORIES = ["Crypto & Elysium", "Stocks", "Composites", "Launched on Montra", "Stablecoin"];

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
  const [pickerOpen, setPickerOpen] = useState(false);
  const [quoteSearch, setQuoteSearch] = useState("");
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

        // All offers in two paginated calls instead of one request per quote.
        const supported = new Map(SUPPORTED_QUOTES.map((q) => [q.address.toLowerCase(), q]));
        const firstPage = await fetch(`${API}/api/quotes?page=1`);
        if (!firstPage.ok) throw new Error("Montra API quotes request failed.");
        const firstData = await firstPage.json();
        const pages = Math.max(1, Number(firstData.pages ?? 1));
        const restPages = await Promise.all(
          Array.from({ length: pages - 1 }, (_, i) =>
            fetch(`${API}/api/quotes?page=${i + 2}`).then((r) => (r.ok ? r.json() : { quotes: [] }))
          )
        );
        const listedQuotes = [firstData, ...restPages].flatMap((d) => d.quotes ?? []);
        const perQuote = listedQuotes
          .filter((pair: { address?: string; offers?: Offer[] }) =>
            pair.address && supported.has(pair.address.toLowerCase()) && Array.isArray(pair.offers) && pair.offers.length > 0)
          .map((pair: { address: string; offers: Offer[] }) => {
            const { address, symbol } = supported.get(pair.address.toLowerCase()) as { address: string; symbol: string };
            return pair.offers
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
          });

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
            <span className="config-group-label">Quote asset <small>{quotes.length} pairs</small></span>
            <button type="button" className="quote-selected" onClick={() => setPickerOpen((open) => !open)} aria-expanded={pickerOpen}>
              {quoteLogo(SUPPORTED_QUOTES.find((q) => q.symbol === selectedQuote)?.address)
                ? <img className="segment-logo" src={quoteLogo(SUPPORTED_QUOTES.find((q) => q.symbol === selectedQuote)?.address)} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                : <span className="quote-initial">{selectedQuote.slice(0, 1)}</span>}
              <b>{selectedQuote}</b>
              <small>{SUPPORTED_QUOTES.find((q) => q.symbol === selectedQuote)?.category}</small>
              <span className="quote-change">{pickerOpen ? "Close" : "Change"}</span>
            </button>
            {pickerOpen && (
              <div className="quote-picker">
                <input
                  className="quote-search"
                  type="search"
                  placeholder={`Search ${quotes.length} quote assets…`}
                  value={quoteSearch}
                  onChange={(e) => setQuoteSearch(e.target.value)}
                  autoFocus
                />
                <div className="quote-picker-scroll">
                  {QUOTE_CATEGORIES.map((category) => {
                    const inCategory = SUPPORTED_QUOTES.filter((q) =>
                      q.category === category && quotes.includes(q.symbol) &&
                      (q.symbol.toLowerCase().includes(quoteSearch.trim().toLowerCase()) ||
                        q.address.toLowerCase().includes(quoteSearch.trim().toLowerCase())));
                    if (!inCategory.length) return null;
                    return (
                      <div key={category} className="quote-category">
                        <span className="quote-category-label">{category} · {inCategory.length}</span>
                        <div className="segmented wrap">
                          {inCategory.map(({ address, symbol }) => {
                            const logo = quoteLogo(address);
                            return (
                              <button
                                key={symbol}
                                type="button"
                                className={symbol === selectedQuote ? "segment active" : "segment"}
                                onClick={() => { setSelectedQuote(symbol); setPickerOpen(false); setQuoteSearch(""); }}
                              >
                                {logo ? <img className="segment-logo" src={logo} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} /> : <span className="quote-initial small">{symbol.slice(0, 1)}</span>}
                                {symbol}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                  {!SUPPORTED_QUOTES.some((q) => quotes.includes(q.symbol) && q.symbol.toLowerCase().includes(quoteSearch.trim().toLowerCase())) && (
                    <p className="config-message">No quote asset matches “{quoteSearch}”.</p>
                  )}
                </div>
              </div>
            )}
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
