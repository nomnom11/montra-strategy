import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatUnits,
  http,
  parseAbi,
  type Address,
  type Hex
} from "viem";
import { ArrowDownUp, ArrowUpRight, Coins, RefreshCw, Wallet } from "lucide-react";
import type { SwapTarget } from "./SwapPanel";
import { quoteLogo } from "./quoteLogos";

// Creator-fee claim paths, verified read-only on Elysium (14 Dec 2026):
// - recipientKind "creator": hook.claim(poolId, to) selector 0x96c144f0,
//   only the recipient wallet can call it; returns the claimable amount.
//   Simulated from FND creator: returns 63360000000000 wei = creatorFees.
// - recipientKind "splitter" (our launch split 90/10): the splitter clone
//   must claim from the hook itself; splitter.distribute() (0xe4fc6b6d) is
//   permissionless and pays every recipient their share. Simulated on the
//   Blobcat/BLOB splitter: returns 660000000000000 = creatorFees, callable
//   from any address. This is how the platform wallet (10%) gets paid.
// - recipientKind "holders": fees stream to holders, not directly claimable.
//
// Discovery: the Montra API indexes tokens by creator only, NOT by fee
// recipient. Splitter tokens where a wallet is a recipient (e.g. the
// platform wallet) are enumerated on-chain from the splitter-init event
// (topic below; data = quote, recipients[], shares[]), cached in
// localStorage and scanned incrementally from the last seen block.
const API = "https://api.montramarkets.xyz";
const HOOK = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec" as Address;
const EXPLORER = "https://elysium.kinetiq.xyz/explorer";
const SPLITTER_INIT_TOPIC =
  "0xd5070c73182c83e7d6d77fa17c41798eed9244146e6d8da29e93de4ed64b6b4f" as Hex;

const elysium = defineChain({
  id: 99901,
  name: "Elysium",
  nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } }
});
const publicClient = createPublicClient({
  chain: elysium,
  transport: http("https://rpc.elysium.kinetiq.xyz")
});

const hookAbi = parseAbi([
  "function claim(bytes32 poolId, address to) returns (uint256)"
]);
const splitterAbi = parseAbi([
  "function distribute() returns (uint256)",
  "function token() view returns (address)",
  "function owed(address) view returns (uint256)"
]);

type FeeRow = {
  token: string;
  name: string;
  symbol: string;
  imageUrl?: string;
  poolId: string;
  quoteSymbol: string;
  quoteAddress?: string;
  quoteDecimals: number;
  kind: "creator" | "wallet" | "splitter" | "holders";
  splitter?: string;
  shareBps: number; // 10000 = 100%
  claimable: bigint; // this wallet's share, in quote currency raw units
  totalClaimable: bigint; // whole pool creator fees unclaimed
};

type SplitterHit = { splitter: string; poolId: string; shareBps: number };

type Props = {
  walletAddress: string;
  onConnect: () => void;
  getProvider: () => { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } | undefined;
};

function fmtAmount(raw: bigint, decimals: number): string {
  const value = Number(formatUnits(raw, decimals));
  if (!Number.isFinite(value)) return formatUnits(raw, decimals);
  if (value === 0) return "0";
  if (value < 0.000001) return value.toExponential(2);
  return value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 6 : 4 });
}

const short = (addr: string) => `${addr.slice(0, 6)}…${addr.slice(-4)}`;

// Decode splitter-init log data: (address quote, address[] recipients, uint256[] shares)
function decodeSplitterLog(data: string, wallet: string): number | null {
  const hex = data.startsWith("0x") ? data.slice(2) : data;
  const word = (i: number) => hex.slice(i * 64, i * 64 + 64);
  try {
    const recOffset = Number(BigInt("0x" + word(1))) / 32;
    const shareOffset = Number(BigInt("0x" + word(2))) / 32;
    const count = Number(BigInt("0x" + word(recOffset)));
    for (let i = 0; i < count; i++) {
      const recipient = "0x" + word(recOffset + 1 + i).slice(24);
      if (recipient.toLowerCase() === wallet.toLowerCase()) {
        return Number(BigInt("0x" + word(shareOffset + 1 + i)));
      }
    }
  } catch { /* malformed log */ }
  return null;
}

async function scanSplitterHits(wallet: string): Promise<SplitterHit[]> {
  const cacheKey = `montra-strategy.splitterScan.${wallet.toLowerCase()}`;
  let cached: { block: string; hits: SplitterHit[] } = { block: "0", hits: [] };
  try {
    const raw = window.localStorage.getItem(cacheKey);
    if (raw) cached = JSON.parse(raw);
  } catch { /* storage unavailable */ }
  const head = await publicClient.getBlockNumber();
  const fromBlock = BigInt(cached.block || "0");
  if (fromBlock > 0n && fromBlock >= head) return cached.hits;
  const logs = await publicClient.getLogs({
    fromBlock: fromBlock > 0n ? fromBlock + 1n : 0n,
    toBlock: head,
    topics: [SPLITTER_INIT_TOPIC]
  } as never);
  const hits = [...cached.hits];
  const seen = new Set(hits.map((h) => h.splitter.toLowerCase()));
  for (const log of logs as Array<{ address: string; topics: string[]; data: string }>) {
    if (seen.has(log.address.toLowerCase())) continue;
    if (!log.data.toLowerCase().includes(wallet.slice(2).toLowerCase())) continue;
    const shareBps = decodeSplitterLog(log.data, wallet);
    if (shareBps !== null) {
      hits.push({ splitter: log.address, poolId: log.topics[2] ?? "", shareBps });
      seen.add(log.address.toLowerCase());
    }
  }
  try {
    window.localStorage.setItem(cacheKey, JSON.stringify({ block: head.toString(), hits }));
  } catch { /* storage unavailable */ }
  return hits;
}

async function fetchTokenDetail(address: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${API}/api/tokens/${address.toLowerCase()}`);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function rowFromDetail(detail: Record<string, unknown>, wallet: string): FeeRow | null {
  const stats = (detail.stats ?? {}) as Record<string, string>;
  const quote = (detail.quote ?? {}) as Record<string, unknown>;
  const kind = String(detail.recipientKind ?? "");
  const totalClaimable =
    BigInt(stats.creatorFees ?? "0") - BigInt(stats.creatorClaimed ?? "0");
  const base = {
    token: String(detail.address ?? ""),
    name: String(detail.name ?? "Unnamed token"),
    symbol: String(detail.symbol ?? "?"),
    imageUrl: typeof detail.imageUrl === "string" ? detail.imageUrl : undefined,
    poolId: String(detail.poolId ?? ""),
    quoteSymbol: String(quote.symbol ?? "HYPE"),
    quoteAddress: typeof quote.address === "string" ? quote.address : undefined,
    quoteDecimals: typeof quote.decimals === "number" ? quote.decimals : 18,
    totalClaimable: totalClaimable > 0n ? totalClaimable : 0n
  };
  if (kind === "creator" || kind === "wallet") {
    if (String(detail.recipient ?? "").toLowerCase() !== wallet.toLowerCase()) return null;
    return { ...base, kind, shareBps: 10000, claimable: base.totalClaimable };
  }
  if (kind === "splitter") {
    const splitter = (detail.splitter ?? {}) as { address?: string; recipients?: string[]; shares?: number[] };
    const idx = (splitter.recipients ?? []).findIndex(
      (r) => r.toLowerCase() === wallet.toLowerCase()
    );
    if (idx < 0) return null;
    const shareBps = Number(splitter.shares?.[idx] ?? 0);
    return {
      ...base,
      kind,
      splitter: splitter.address,
      shareBps,
      claimable: (base.totalClaimable * BigInt(shareBps)) / 10000n
    };
  }
  if (kind === "holders") {
    if (String(detail.creator ?? "").toLowerCase() !== wallet.toLowerCase()) return null;
    return { ...base, kind, shareBps: 0, claimable: 0n };
  }
  return null;
}

// Shared claim execution (Claim fees page + token detail Creator fees card):
// silent simulation first — failure means no wallet prompt — then the wallet
// confirms, and we wait for the receipt. Returns the tx hash.
export async function executeFeeClaim(args: {
  kind: string;
  poolId: string;
  splitter?: string;
  walletAddress: string;
  getProvider: Props["getProvider"];
}): Promise<string> {
  const provider = args.getProvider();
  if (!provider) throw new Error("Wallet not found.");
  const walletClient = createWalletClient({ chain: elysium, transport: custom(provider as never) });
  const chainId = await walletClient.getChainId();
  if (chainId !== 99901) throw new Error("Your wallet must be on the Elysium network (Chain ID 99901).");
  const call = args.kind === "splitter" && args.splitter
    ? { address: args.splitter as Address, abi: splitterAbi, functionName: "distribute" as const, args: [] as const }
    : { address: HOOK, abi: hookAbi, functionName: "claim" as const, args: [args.poolId as Hex, args.walletAddress as Address] as const };
  await publicClient.simulateContract({ ...call, account: args.walletAddress as Address } as never);
  const hash = await walletClient.writeContract({ ...call, account: args.walletAddress as Address } as never);
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error("The claim transaction failed on-chain.");
  return hash;
}

export default function ClaimFeesPanel({ walletAddress, onConnect, getProvider, onSwap }: Props & { onSwap?: (target: SwapTarget) => void }) {
  const [rows, setRows] = useState<FeeRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const [claiming, setClaiming] = useState<string>(""); // token address or "all"
  const [reloadTick, setReloadTick] = useState(0);

  const load = useCallback(async () => {
    if (!walletAddress) { setRows([]); return; }
    setLoading(true);
    setError("");
    try {
      // 1) Tokens created by this wallet (API indexes creator).
      const creatorAddresses: string[] = [];
      for (let page = 1; page <= 5; page++) {
        const res = await fetch(
          `${API}/api/tokens?creator=${walletAddress.toLowerCase()}&limit=100&page=${page}`
        );
        if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
        const data = await res.json();
        const tokens = Array.isArray(data.tokens) ? data.tokens : [];
        for (const t of tokens) if (t?.address) creatorAddresses.push(String(t.address));
        if (tokens.length < 100) break;
      }
      // 2) Splitter tokens where this wallet is a fee recipient (on-chain scan).
      setScanning(true);
      const hits = await scanSplitterHits(walletAddress).catch(() => [] as SplitterHit[]);
      setScanning(false);
      const splitterTokens: string[] = [];
      for (const hit of hits) {
        try {
          const token = await publicClient.readContract({
            address: hit.splitter as Address, abi: splitterAbi, functionName: "token"
          });
          splitterTokens.push(token as string);
        } catch { /* skip unreadable splitter */ }
      }
      const all = [...new Set([...creatorAddresses, ...splitterTokens].map((a) => a.toLowerCase()))];
      const details = await Promise.all(all.map(fetchTokenDetail));
      const next = details
        .map((d) => (d ? rowFromDetail(d, walletAddress) : null))
        .filter((r): r is FeeRow => r !== null)
        .sort((a, b) => (b.claimable > a.claimable ? 1 : b.claimable < a.claimable ? -1 : 0));
      setRows(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load creator fees.");
    } finally {
      setLoading(false);
      setScanning(false);
    }
  }, [walletAddress]);

  useEffect(() => { void load(); }, [load, reloadTick]);

  const claimableRows = useMemo(
    () => rows.filter((r) => r.kind !== "holders" && r.claimable > 0n),
    [rows]
  );
  const totals = useMemo(() => {
    const map = new Map<string, { amount: bigint; decimals: number; address?: string }>();
    for (const r of claimableRows) {
      const cur = map.get(r.quoteSymbol) ?? { amount: 0n, decimals: r.quoteDecimals, address: r.quoteAddress };
      cur.amount += r.claimable;
      map.set(r.quoteSymbol, cur);
    }
    return [...map.entries()];
  }, [claimableRows]);

  const claimOne = (row: FeeRow): Promise<string> =>
    executeFeeClaim({
      kind: row.kind, poolId: row.poolId, splitter: row.splitter,
      walletAddress, getProvider
    });

  const handleClaim = async (row: FeeRow) => {
    if (!walletAddress) { onConnect(); return; }
    setClaiming(row.token);
    setStatus(`Claiming ${fmtAmount(row.claimable, row.quoteDecimals)} ${row.quoteSymbol} from $${row.symbol}…`);
    setTxHash("");
    try {
      const hash = await claimOne(row);
      setTxHash(hash);
      setStatus(`Claimed ${fmtAmount(row.claimable, row.quoteDecimals)} ${row.quoteSymbol} from $${row.symbol}.`);
      setReloadTick((n) => n + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Claim failed.";
      setStatus(/user rejected|denied/i.test(message)
        ? "Cancelled in wallet — nothing was sent."
        : `Claim couldn't execute. Nothing was sent. (${message.slice(0, 140)})`);
    } finally {
      setClaiming("");
    }
  };

  const handleClaimAll = async () => {
    if (!walletAddress) { onConnect(); return; }
    setClaiming("all");
    setTxHash("");
    let done = 0;
    try {
      for (const row of claimableRows) {
        setStatus(`Claiming ${done + 1}/${claimableRows.length}: $${row.symbol}…`);
        const hash = await claimOne(row);
        setTxHash(hash);
        done++;
      }
      setStatus(`Claimed fees from ${done} token${done === 1 ? "" : "s"}.`);
      setReloadTick((n) => n + 1);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Claim failed.";
      setStatus(/user rejected|denied/i.test(message)
        ? `Stopped — ${done} claim${done === 1 ? "" : "s"} completed before cancellation.`
        : `Stopped after ${done} claim${done === 1 ? "" : "s"}. (${message.slice(0, 140)})`);
      if (done > 0) setReloadTick((n) => n + 1);
    } finally {
      setClaiming("");
    }
  };

  return (
    <section className="launches-section" id="claim-fees">
      <div className="section-heading">
        <div>
          <div className="eyebrow">CREATOR FEES</div>
          <h2>Claim your fees.</h2>
        </div>
        <p>
          Trading fees earned by your tokens — including your share of split-fee
          launches — read live from Montra and claimed straight to your wallet.
        </p>
      </div>

      {!walletAddress ? (
        <div className="launches-empty">
          <div className="empty-icon"><Wallet size={22} /></div>
          <h3>Connect your wallet to see your fees.</h3>
          <p>Fees are listed for the connected wallet only, per quote currency.</p>
          <button className="primary-button" onClick={onConnect}>Connect wallet</button>
        </div>
      ) : loading && rows.length === 0 ? (
        <div className="launches-empty">
          <div className="empty-icon"><Coins size={22} /></div>
          <h3>{scanning ? "Scanning fee splits on-chain…" : "Loading your creator fees…"}</h3>
          <p>Checking tokens you created and split-fee launches where you receive a share.</p>
        </div>
      ) : error && rows.length === 0 ? (
        <div className="launches-empty">
          <h3>Could not load creator fees.</h3>
          <p>{error}</p>
          <button className="primary-button" onClick={() => setReloadTick((n) => n + 1)}>Try again</button>
        </div>
      ) : (
        <>
          <div className="claim-summary">
            {totals.length === 0 ? (
              <span>No claimable fees right now for {short(walletAddress)}.</span>
            ) : (
              totals.map(([symbol, t]) => (
                <span className="claim-total" key={symbol}>
                  {quoteLogo(t.address) ? <img className="quote-logo" src={quoteLogo(t.address)} alt="" /> : null}
                  <b>{fmtAmount(t.amount, t.decimals)}</b> {symbol}
                </span>
              ))
            )}
            <span className="claim-summary-actions">
              <button className="ghost-button" onClick={() => setReloadTick((n) => n + 1)} disabled={loading || claiming !== ""}>
                <RefreshCw size={14} /> Refresh
              </button>
              {claimableRows.length > 1 ? (
                <button className="primary-button" onClick={handleClaimAll} disabled={claiming !== ""}>
                  {claiming === "all" ? "Claiming…" : `Claim all (${claimableRows.length})`}
                </button>
              ) : null}
            </span>
          </div>
          {status ? (
            <p className="claim-status">
              {status}
              {txHash ? (
                <> <a href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noreferrer">
                  View tx <ArrowUpRight size={13} />
                </a></>
              ) : null}
            </p>
          ) : null}
          <div className="launches-grid">
            {rows.map((r) => (
              <article className="launch-card clickable" key={r.token} onClick={(e) => { if (!(e.target as HTMLElement).closest("button, a")) window.location.hash = `token/${r.token}`; }}>
                <div className="launch-card-top">
                  <div className="launch-avatar">
                    {r.imageUrl
                      ? <img src={r.imageUrl} alt={r.symbol} loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                      : Array.from(r.symbol || "?")[0]}
                  </div>
                  <div className="launch-card-title">
                    <strong>{r.name}</strong>
                    <span>
                      ${r.symbol} · pair {quoteLogo(r.quoteAddress) ? <img className="quote-logo" src={quoteLogo(r.quoteAddress)} alt="" /> : null}{r.quoteSymbol}
                      {r.kind === "splitter" ? ` · your share ${r.shareBps / 100}%` : ""}
                    </span>
                  </div>
                  <span className="launch-badge">{r.kind === "holders" ? "HOLDERS" : "FEES"}</span>
                </div>
                <div className="launch-card-meta">
                  {r.kind === "holders" ? (
                    <span>Creator fees stream to holders — not directly claimable.</span>
                  ) : (
                    <span>
                      Claimable <b>{fmtAmount(r.claimable, r.quoteDecimals)} {r.quoteSymbol}</b>
                      {r.kind === "splitter"
                        ? ` of ${fmtAmount(r.totalClaimable, r.quoteDecimals)} ${r.quoteSymbol} total`
                        : ""}
                    </span>
                  )}
                </div>
                <div className="launch-card-actions">
                  <a href={`https://montramarkets.xyz/token/${r.token}`} target="_blank" rel="noreferrer">
                    View on Montra <ArrowUpRight size={13} />
                  </a>
                  <button
                    className="swap-card-button"
                    onClick={() => onSwap?.({
                      address: r.token, symbol: r.symbol, name: r.name, logo: r.imageUrl,
                      quoteSymbol: r.quoteSymbol, quoteAddress: r.quoteAddress
                    })}
                  >
                    <ArrowDownUp size={13} /> Swap
                  </button>
                  {r.kind !== "holders" ? (
                    <button
                      className="primary-button claim-button"
                      onClick={() => handleClaim(r)}
                      disabled={r.claimable === 0n || claiming !== ""}
                    >
                      {claiming === r.token
                        ? "Claiming…"
                        : r.claimable === 0n
                          ? "Nothing to claim"
                          : `Claim ${fmtAmount(r.claimable, r.quoteDecimals)} ${r.quoteSymbol}`}
                    </button>
                  ) : null}
                </div>
              </article>
            ))}
          </div>
          {rows.length === 0 ? (
            <p className="claim-status">
              No fee-earning tokens found for this wallet yet. Launch a token or
              receive a fee split and it will appear here.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
