import { useEffect, useState } from "react";
import { createPublicClient, formatUnits, http } from "viem";

const FACTORY = "0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15" as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const KNTQ_ADDRESS = "0xe45a355d9e9cAd2aD85F2d03E3eE3102A036acF0";
const WNVDAx_ADDRESS = "0x11265018bF2d5a99fb71EFaE73aD670203C1dF44";
const NVDA3L_ADDRESS = "0xC4be5f25DFaA81ed188dB01fEE37e2ED4163C8D5";
const EQSPCX_ADDRESS = "0x8264c91CedFE6CC078116083d5a3e198c16B1898";
const EQTSLA_ADDRESS = "0x7559191F12413d122493Fe43dE6d0B4544C6579F";
const BLOB_ADDRESS = "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac";
const SUPPORTED_QUOTES = new Set([ZERO_ADDRESS.toLowerCase(),KNTQ_ADDRESS.toLowerCase(),WNVDAx_ADDRESS.toLowerCase(),NVDA3L_ADDRESS.toLowerCase(),EQSPCX_ADDRESS.toLowerCase(),EQTSLA_ADDRESS.toLowerCase(),BLOB_ADDRESS.toLowerCase()]);
const getQuoteSymbol = (address: string) => { const a=address.toLowerCase(); if(a===ZERO_ADDRESS.toLowerCase()) return "HYPE"; if(a===KNTQ_ADDRESS.toLowerCase()) return "KNTQ"; if(a===WNVDAx_ADDRESS.toLowerCase()) return "wNVDAx"; if(a===NVDA3L_ADDRESS.toLowerCase()) return "xyz:NVDA3L"; if(a===EQSPCX_ADDRESS.toLowerCase()) return "EQSPCX"; if(a===EQTSLA_ADDRESS.toLowerCase()) return "EQTSLA"; if(a===BLOB_ADDRESS.toLowerCase()) return "BLOB"; return address; };

const factoryAbi = [
  {
    type: "function",
    name: "configCount",
    stateMutability: "view",
    inputs: [],
    outputs: [{ name: "", type: "uint256" }]
  },
  {
    type: "function",
    name: "getConfig",
    stateMutability: "view",
    inputs: [{ name: "id", type: "uint256" }],
    outputs: [{
      name: "cfg",
      type: "tuple",
      components: [
        { name: "moduleSetId", type: "uint256" },
        { name: "quote", type: "address" },
        { name: "baseSupply", type: "uint256" },
        { name: "tickSpacing", type: "int24" },
        { name: "startTick", type: "int24" },
        { name: "graduationTicks", type: "uint24" },
        { name: "lpLineTicks", type: "uint24" },
        { name: "totalFeePips", type: "uint24" },
        { name: "totalFeeMinPips", type: "uint24" },
        { name: "protocolFeePips", type: "uint24" },
        { name: "lpFeePips", type: "uint24" },
        { name: "earlyBuyFeeStartPips", type: "uint24" },
        { name: "earlyBuyFeeWindow", type: "uint32" },
        { name: "liquidityPolicy", type: "address" },
        { name: "liquiditySealed", type: "bool" },
        { name: "streamDuration", type: "uint32" },
        { name: "pushBountyBps", type: "uint16" },
        { name: "pushFloor", type: "uint128" },
        { name: "enabled", type: "bool" },
        { name: "exists", type: "bool" }
      ]
    }]
  }
] as const;

type LaunchConfig = {
  baseSupply: bigint;
  quote: string;
  totalFeePips: bigint;
  enabled: boolean;
  exists: boolean;
};

type ConfigOption = LaunchConfig & { id: number };

export type LaunchConfigSummary = {
  id: number;
  supply: string;
  fee: string;
  quote: string;
  baseSupply: bigint;
  totalFeePips: bigint;
  quoteAddress: string;
};

type Props = {
  onSelectionChange: (config: LaunchConfigSummary | null) => void;
};

const client = createPublicClient({
  transport: http("https://rpc.montramarkets.xyz")
});

export default function LaunchConfigPanel({ onSelectionChange }: Props) {
  const [configs, setConfigs] = useState<ConfigOption[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadConfigs() {
      try {
        setLoading(true);
        setError("");

        const count = await client.readContract({
          address: FACTORY,
          abi: factoryAbi,
          functionName: "configCount"
        });

        const ids = Array.from({ length: Number(count) }, (_, id) => id);
        const results: ConfigOption[] = [];

        const readConfig = async (id: number) => {
          for (let attempt = 0; attempt < 4; attempt++) {
            try {
              const cfg = await client.readContract({
                address: FACTORY,
                abi: factoryAbi,
                functionName: "getConfig",
                args: [BigInt(id)]
              }) as unknown as LaunchConfig;
              return { id, ...cfg };
            } catch (error) {
              if (attempt === 3) throw error;
              await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
            }
          }
          throw new Error("Gagal membaca konfigurasi " + id);
        };

        for (let i = 0; i < ids.length; i += 8) {
          const batch = ids.slice(i, i + 8);
          const batchResults = await Promise.all(batch.map(readConfig));
          results.push(...batchResults);
        }
        const seen = new Set<string>();
        const active = results
          .filter((cfg) => cfg.exists && SUPPORTED_QUOTES.has(cfg.quote.toLowerCase()))
          .filter((cfg) => {
            const key = cfg.quote.toLowerCase() + "|" + cfg.totalFeePips + "|" + cfg.baseSupply.toString();
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          })
          .sort((a, b) => {
            const qa = getQuoteSymbol(a.quote), qb = getQuoteSymbol(b.quote);
            const rank = (q: string) => (q === "HYPE" ? 0 : 1);
            return rank(qa) - rank(qb) || qa.localeCompare(qb) || Number(a.totalFeePips - b.totalFeePips);
          });
        if (!cancelled) {
          setConfigs(active);
          setSelectedId(active.length ? String(active[0].id) : "");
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

  const selected = configs.find((cfg) => String(cfg.id) === selectedId);
  useEffect(() => {
    if (!selected) {
      onSelectionChange(null);
      return;
    }

    onSelectionChange({
      id: selected.id,
      supply: Number(formatUnits(selected.baseSupply, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 }),
      fee: `${(Number(selected.totalFeePips) / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`,
      quote: getQuoteSymbol(selected.quote),
      baseSupply: selected.baseSupply,
      totalFeePips: selected.totalFeePips,
      quoteAddress: selected.quote
    });
  }, [selected, onSelectionChange]);

  const supply = selected
    ? Number(formatUnits(selected.baseSupply, 18)).toLocaleString("en-US", { maximumFractionDigits: 4 })
    : "—";
  const fee = selected
    ? `${(Number(selected.totalFeePips) / 10000).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`
    : "—";
  const quote = selected
    ? (getQuoteSymbol(selected.quote))
    : "—";

  return (
    <div className="launch-config-panel">
      <div className="config-panel-heading">
        <label htmlFor="montra-config">Launch configuration <span className="optional">Live from Montra Factory</span></label>
        <span className="config-live"><i /> READ ONLY</span>
      </div>
      {loading ? (
        <p className="config-message">Loading active configurations from Montra…</p>
      ) : error ? (
        <p className="config-message config-error">{error}</p>
      ) : (
        <>
          <select id="montra-config" value={selectedId} onChange={(e) => setSelectedId(e.target.value)}>
            {[...new Set(configs.map((cfg) => getQuoteSymbol(cfg.quote)))].map((symbol) => (
              <optgroup key={symbol} label={symbol}>
                {configs.filter((cfg) => getQuoteSymbol(cfg.quote) === symbol).map((cfg) => (
                  <option key={cfg.id} value={cfg.id}>
                    {symbol} · {Number(cfg.totalFeePips) / 10000}% fee · {Number(formatUnits(cfg.baseSupply, 18)).toLocaleString("en-US")} supply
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
            </div>
          )}
          <p className="config-message">Configuration is read-only. No transaction will be sent.</p>
        </>
      )}
    </div>
  );
}
