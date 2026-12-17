import { useEffect, useMemo, useRef, useState } from "react";
import {
  createPublicClient,
  createWalletClient,
  custom,
  defineChain,
  formatUnits,
  http,
  parseAbi,
  parseUnits,
  type Address
} from "viem";
import { ArrowDownUp, Check, Search } from "lucide-react";
import { SUPPORTED_QUOTES } from "./LaunchConfigPanel";
import { quoteLogo } from "./quoteLogos";
import {
  NotOfficialBadge,
  OfficialBadge,
  isOfficialTraxToken,
  detailLaunchedViaTrax,
  shouldShowTraxNotOfficialBadge,
  useTraxNotOfficialBadges
} from "./traxBadge";

// Swap path proven in Elysium Wallet: Montra router + hook, Uniswap v4 pools
// keyed by (currency0, currency1, dynamic-fee flag 8388608, tick spacing 200,
// Montra hook), currencies sorted ascending (native HYPE = zero address is
// always currency0). A token only has a direct pool against its own quote
// asset — verified read-only: HYPE->UNSEEN and KNTQ<->BLOB quote fine,
// HYPE->BLOB (no direct pool) reverts.
const API = "https://api.montramarkets.xyz";
const ROUTER = "0xc6e9a8e1a99023b67067b8a3605403b8d7b3a157" as Address;
const HOOK = "0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec" as Address;
const ZERO = "0x0000000000000000000000000000000000000000" as Address;
const EXPLORER = "https://elysium.kinetiq.xyz/explorer";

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

const routerAbi = parseAbi([
  "function quoteExactIn((address,address,uint24,int24,address) poolKey, bool zeroForOne, uint128 amountIn) view returns (uint256 amountOut)",
  "function swapExactIn(((address,address,uint24,int24,address),bool,uint128,uint128,address,uint256) params) payable returns (uint256 amountOut)"
]);
const erc20Abi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function decimals() view returns (uint8)",
  "function symbol() view returns (string)",
  "function name() view returns (string)"
]);

type SwapToken = {
  address: string;
  symbol: string;
  name?: string;
  logo?: string;
  group: string;
  recipientKind?: string;
  creator?: string;
  notOfficial?: boolean;
};

type TokenInfo = {
  quoteAddress: string;
  quoteSymbol: string;
} | null;

const QUOTE_TOKENS: SwapToken[] = SUPPORTED_QUOTES.map((q) => ({
  address: q.address,
  symbol: q.symbol,
  logo: quoteLogo(q.address),
  group: q.category
}));

const KNOWN_DECIMALS: Record<string, number> = {
  "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65": 6 // USDC
};

function poolKeyFor(tokenIn: string, tokenOut: string) {
  const a = tokenIn.toLowerCase();
  const b = tokenOut.toLowerCase();
  const [c0, c1] = a < b ? [tokenIn, tokenOut] : [tokenOut, tokenIn];
  return {
    key: [c0 as Address, c1 as Address, 8388608, 200, HOOK] as const,
    zeroForOne: a === c0.toLowerCase()
  };
}

function fmtAmount(raw: bigint, decimals: number): string {
  const value = Number(formatUnits(raw, decimals));
  if (!Number.isFinite(value)) return formatUnits(raw, decimals);
  if (value === 0) return "0";
  if (value < 0.000001) return value.toExponential(2);
  return value.toLocaleString("en-US", { maximumFractionDigits: value < 1 ? 6 : 4 });
}

export type SwapTarget = {
  address: string;
  symbol: string;
  name?: string;
  logo?: string;
  quoteSymbol?: string;
  quoteAddress?: string;
  notOfficial?: boolean;
};

// Resolve a card's quote to the canonical supported quote (HYPE = zero
// address) so the prefilled pair is always the token's real Montra pool.
function resolveQuote(target?: SwapTarget | null): SwapToken {
  if (target) {
    const bySymbol = target.quoteSymbol
      ? QUOTE_TOKENS.find((t) => t.symbol.toLowerCase() === target.quoteSymbol!.toLowerCase())
      : undefined;
    if (bySymbol) return bySymbol;
    if (target.quoteAddress) {
      const byAddress = QUOTE_TOKENS.find(
        (t) => t.address.toLowerCase() === target.quoteAddress!.toLowerCase()
      );
      if (byAddress) return byAddress;
      return {
        address: target.quoteAddress,
        symbol: target.quoteSymbol ?? "?",
        logo: quoteLogo(target.quoteAddress),
        group: "Quote"
      };
    }
  }
  return QUOTE_TOKENS[0]; // HYPE
}

type Props = {
  walletAddress: string;
  onConnect: () => void;
  getProvider: () => { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } | undefined;
  // When set (swap opened from a token card), prefill quote -> token (buy).
  initialTarget?: SwapTarget | null;
  // Embedded in the per-token modal: render only the card, no section heading.
  embedded?: boolean;
  // Token detail page: Buy/Sell tabs, pay-with = the token's quote (the only
  // routable direct pool), receive side fixed to the token.
  variant?: "detail";
};

export default function SwapPanel({ walletAddress, onConnect, getProvider, initialTarget, embedded, variant }: Props) {
  const [tokens, setTokens] = useState<SwapToken[]>(QUOTE_TOKENS);
  const [fromToken, setFromToken] = useState<SwapToken>(() => resolveQuote(initialTarget));
  const [toToken, setToToken] = useState<SwapToken>(() =>
    initialTarget
      ? {
          address: initialTarget.address,
          symbol: initialTarget.symbol,
          name: initialTarget.name,
          logo: initialTarget.logo ?? quoteLogo(initialTarget.address),
          group: "Token",
          notOfficial: initialTarget.notOfficial
        }
      : QUOTE_TOKENS.find((t) => t.symbol === "UNSEEN") ?? QUOTE_TOKENS[1]
  );
  const [pickerSide, setPickerSide] = useState<"from" | "to" | null>(null);
  const [search, setSearch] = useState("");
  const [pasteResult, setPasteResult] = useState<SwapToken | null>(null);
  const [pasteLoading, setPasteLoading] = useState(false);
  const [amountIn, setAmountIn] = useState("");
  const [quoteOut, setQuoteOut] = useState<bigint | null>(null);
  const [impactPct, setImpactPct] = useState<number | null>(null);
  const [quoteError, setQuoteError] = useState("");
  const [quoting, setQuoting] = useState(false);
  const [slippage, setSlippage] = useState(1);
  const [customSlippage, setCustomSlippage] = useState("");
  const [balances, setBalances] = useState<Record<string, bigint>>({});
  const [decimalsMap, setDecimalsMap] = useState<Record<string, number>>({ ...KNOWN_DECIMALS });
  const [infoMap, setInfoMap] = useState<Record<string, TokenInfo>>({});
  const [phase, setPhase] = useState<"idle" | "simulating" | "approving" | "confirming" | "done" | "error">("idle");
  const [status, setStatus] = useState("");
  const [txHash, setTxHash] = useState("");
  const quoteSeq = useRef(0);
  // Not official badge for TRAX-named tokens launched through this site.
  const notOfficialBadges = useTraxNotOfficialBadges([
    ...tokens,
    fromToken,
    toToken,
    ...(pasteResult ? [pasteResult] : [])
  ]);
  const tokenNotOfficial = (t: SwapToken) =>
    t.notOfficial === true || notOfficialBadges.has(t.address.toLowerCase());

  const decimalsOf = (t: SwapToken) =>
    t.address.toLowerCase() === ZERO ? 18 : decimalsMap[t.address.toLowerCase()] ?? 18;
  const fromDecimals = decimalsOf(fromToken);
  const toDecimals = decimalsOf(toToken);
  const effectiveSlippage = customSlippage.trim() !== "" && Number(customSlippage) > 0
    ? Math.min(Number(customSlippage), 50)
    : slippage;

  // Explore tokens join the picker (deduped; quote entries win for logos).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const lists = await Promise.all(
          ["trending", "new", "mcap"].map((sort) =>
            fetch(`${API}/api/tokens?sort=${sort}&limit=24`)
              .then((r) => (r.ok ? r.json() : { tokens: [] }))
              .catch(() => ({ tokens: [] }))
          )
        );
        if (cancelled) return;
        const seen = new Set(QUOTE_TOKENS.map((t) => t.address.toLowerCase()));
        const extra: SwapToken[] = [];
        for (const list of lists) {
          for (const t of list.tokens ?? []) {
            if (!t.address || seen.has(t.address.toLowerCase())) continue;
            seen.add(t.address.toLowerCase());
            extra.push({
              address: t.address,
              symbol: t.symbol ?? "?",
              name: t.name,
              logo: t.imageUrl,
              group: "Explore",
              recipientKind: t.recipientKind,
              creator: t.creator
            });
          }
        }
        if (extra.length) setTokens([...QUOTE_TOKENS, ...extra]);
      } catch { /* picker still has the 54 quotes */ }
    })();
    return () => { cancelled = true; };
  }, []);

  // Decimals + pool quote info for the selected pair (cached).
  useEffect(() => {
    for (const t of [fromToken, toToken]) {
      const addr = t.address.toLowerCase();
      if (addr === ZERO) continue;
      if (decimalsMap[addr] === undefined) {
        publicClient.readContract({ address: t.address as Address, abi: erc20Abi, functionName: "decimals" })
          .then((d) => setDecimalsMap((m) => ({ ...m, [addr]: Number(d) })))
          .catch(() => setDecimalsMap((m) => ({ ...m, [addr]: 18 })));
      }
      if (infoMap[addr] === undefined) {
        fetch(`${API}/api/tokens/${addr}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((d) => {
            const info: TokenInfo = d?.quote?.address
              ? { quoteAddress: d.quote.address.toLowerCase(), quoteSymbol: d.quote.symbol ?? "?" }
              : null;
            setInfoMap((m) => ({ ...m, [addr]: info }));
          })
          .catch(() => setInfoMap((m) => ({ ...m, [addr]: null })));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromToken, toToken]);

  // Balances for the connected wallet.
  useEffect(() => {
    if (!walletAddress) { setBalances({}); return; }
    let cancelled = false;
    (async () => {
      const next: Record<string, bigint> = {};
      for (const t of [fromToken, toToken]) {
        try {
          next[t.address.toLowerCase()] = t.address.toLowerCase() === ZERO
            ? await publicClient.getBalance({ address: walletAddress as Address })
            : await publicClient.readContract({
                address: t.address as Address, abi: erc20Abi, functionName: "balanceOf",
                args: [walletAddress as Address]
              });
        } catch { /* leave unset */ }
      }
      if (!cancelled) setBalances((b) => ({ ...b, ...next }));
    })();
    return () => { cancelled = true; };
  }, [walletAddress, fromToken, toToken, txHash]);

  const fromInfo = infoMap[fromToken.address.toLowerCase()];
  const toInfo = infoMap[toToken.address.toLowerCase()];
  const knownNonRoutable =
    fromToken.address.toLowerCase() !== toToken.address.toLowerCase() &&
    ((fromInfo && fromInfo.quoteAddress !== toToken.address.toLowerCase() &&
      !(toInfo && toInfo.quoteAddress === fromToken.address.toLowerCase())) ||
     (toInfo && toInfo.quoteAddress !== fromToken.address.toLowerCase() &&
      !(fromInfo && fromInfo.quoteAddress === toToken.address.toLowerCase())));
  const routableHint = knownNonRoutable
    ? fromInfo && fromInfo.quoteAddress !== toToken.address.toLowerCase()
      ? { token: fromToken, quoteSymbol: fromInfo.quoteSymbol, quoteAddress: fromInfo.quoteAddress }
      : toInfo
        ? { token: toToken, quoteSymbol: toInfo.quoteSymbol, quoteAddress: toInfo.quoteAddress }
        : null
    : null;

  const parsedAmountIn = useMemo(() => {
    const v = amountIn.trim();
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)) return null;
    try {
      const raw = parseUnits(v, fromDecimals);
      return raw > 0n ? raw : null;
    } catch { return null; }
  }, [amountIn, fromDecimals]);

  // Live quote (debounced) straight from the router.
  useEffect(() => {
    const seq = ++quoteSeq.current;
    setQuoteOut(null);
    setImpactPct(null);
    setQuoteError("");
    if (!parsedAmountIn || fromToken.address.toLowerCase() === toToken.address.toLowerCase()) return;
    if (knownNonRoutable) return;
    setQuoting(true);
    const timer = window.setTimeout(async () => {
      try {
        const { key, zeroForOne } = poolKeyFor(fromToken.address, toToken.address);
        const out = await publicClient.readContract({
          address: ROUTER, abi: routerAbi, functionName: "quoteExactIn",
          args: [key, zeroForOne, parsedAmountIn]
        });
        if (quoteSeq.current !== seq) return;
        setQuoteOut(out);
        // Price impact vs a 1%-size reference quote.
        const refIn = parsedAmountIn / 100n;
        if (refIn > 0n && out > 0n) {
          try {
            const refOut = await publicClient.readContract({
              address: ROUTER, abi: routerAbi, functionName: "quoteExactIn",
              args: [key, zeroForOne, refIn]
            });
            if (quoteSeq.current !== seq) return;
            if (refOut > 0n) {
              const rate = Number(out) / Number(parsedAmountIn);
              const refRate = Number(refOut) / Number(refIn);
              const impact = (1 - rate / refRate) * 100;
              setImpactPct(Number.isFinite(impact) && impact > 0.01 ? impact : null);
            }
          } catch { /* impact is optional */ }
        }
      } catch {
        if (quoteSeq.current !== seq) return;
        setQuoteError(
          `The Montra pool couldn't quote ${fromToken.symbol} → ${toToken.symbol} — ` +
          `there may be no liquidity in that direction right now. Nothing was sent.`
        );
      } finally {
        if (quoteSeq.current === seq) setQuoting(false);
      }
    }, 450);
    return () => window.clearTimeout(timer);
  }, [parsedAmountIn, fromToken, toToken, knownNonRoutable]);

  const flip = () => {
    setFromToken(toToken);
    setToToken(fromToken);
    setAmountIn("");
    setPhase("idle");
    setStatus("");
  };

  const setMax = () => {
    const bal = balances[fromToken.address.toLowerCase()];
    if (bal === undefined) return;
    // Keep a little HYPE back for gas when paying with native HYPE.
    const usable = fromToken.address.toLowerCase() === ZERO
      ? (bal > parseUnits("0.001", 18) ? bal - parseUnits("0.001", 18) : 0n)
      : bal;
    setAmountIn(formatUnits(usable, fromDecimals));
  };

  const pickToken = (t: SwapToken) => {
    if (pickerSide === "from") {
      if (t.address.toLowerCase() === toToken.address.toLowerCase()) setToToken(fromToken);
      setFromToken(t);
    } else {
      if (t.address.toLowerCase() === fromToken.address.toLowerCase()) setFromToken(toToken);
      setToToken(t);
    }
    setPickerSide(null);
    setSearch("");
    setPasteResult(null);
    setPhase("idle");
    setStatus("");
  };

  // Paste-a-CA lookup in the picker search.
  useEffect(() => {
    const q = search.trim();
    setPasteResult(null);
    if (!/^0x[0-9a-fA-F]{40}$/.test(q)) return;
    if (tokens.some((t) => t.address.toLowerCase() === q.toLowerCase())) return;
    let cancelled = false;
    setPasteLoading(true);
    (async () => {
      try {
        const res = await fetch(`${API}/api/tokens/${q.toLowerCase()}`);
        const d = res.ok ? await res.json() : null;
        if (cancelled) return;
        if (d?.symbol) {
          setPasteResult({
            address: q, symbol: d.symbol, name: d.name, logo: d.imageUrl, group: "Pasted CA",
            recipientKind: d.recipientKind,
            creator: d.creator,
            notOfficial: shouldShowTraxNotOfficialBadge({
              address: q, name: d.name, symbol: d.symbol, creator: d.creator,
              launchedViaTrax: detailLaunchedViaTrax(d)
            })
          });
          return;
        }
        const [symbol, name] = await Promise.all([
          publicClient.readContract({ address: q as Address, abi: erc20Abi, functionName: "symbol" }).catch(() => null),
          publicClient.readContract({ address: q as Address, abi: erc20Abi, functionName: "name" }).catch(() => null)
        ]);
        if (!cancelled && symbol) {
          setPasteResult({ address: q, symbol: String(symbol), name: name ? String(name) : undefined, group: "Pasted CA" });
        }
      } catch { /* not a token */ }
      finally { if (!cancelled) setPasteLoading(false); }
    })();
    return () => { cancelled = true; };
  }, [search, tokens]);

  const filteredTokens = useMemo(() => {
    // Detail page: pay-with is limited to the routable direct pair.
    if (variant === "detail" && initialTarget) {
      const pair = [resolveQuote(initialTarget), {
        address: initialTarget.address, symbol: initialTarget.symbol,
        name: initialTarget.name, logo: initialTarget.logo ?? quoteLogo(initialTarget.address),
        group: "Token"
      }];
      const q = search.trim().toLowerCase();
      return q ? pair.filter((t) => t.symbol.toLowerCase().includes(q)) : pair;
    }
    const q = search.trim().toLowerCase();
    if (!q) return tokens;
    return tokens.filter((t) =>
      t.symbol.toLowerCase().includes(q) ||
      (t.name ?? "").toLowerCase().includes(q) ||
      t.address.toLowerCase().includes(q)
    );
  }, [tokens, search, variant, initialTarget]);

  const minOut = quoteOut !== null
    ? (quoteOut * BigInt(Math.round((100 - effectiveSlippage) * 100))) / 10000n
    : null;

  const handleSwap = async () => {
    if (!walletAddress) { onConnect(); return; }
    if (!parsedAmountIn || quoteOut === null || minOut === null) return;
    const provider = getProvider();
    if (!provider) {
      setPhase("error");
      setStatus("Wallet not found.");
      return;
    }
    setTxHash("");
    setStatus("");
    const { key, zeroForOne } = poolKeyFor(fromToken.address, toToken.address);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 1200);
    const params = [key, zeroForOne, parsedAmountIn, minOut, walletAddress as Address, deadline] as const;
    const value = fromToken.address.toLowerCase() === ZERO ? parsedAmountIn : 0n;
    const walletClient = createWalletClient({
      chain: elysium,
      transport: custom(provider as never)
    });

    const simulate = () => publicClient.simulateContract({
      address: ROUTER, abi: routerAbi, functionName: "swapExactIn",
      args: [params], account: walletAddress as Address, value
    });

    try {
      const chainId = await walletClient.getChainId();
      if (chainId !== 99901) throw new Error("Your wallet must be on the Elysium network (Chain ID 99901).");
      // Silent simulation first: a failure here means no wallet prompt.
      setPhase("simulating");
      setStatus("Simulating…");
      try {
        await simulate();
      } catch (simError) {
        // Only expected fixable cause: ERC20 allowance. Approve the exact
        // amount, then simulate again before asking for the swap signature.
        let allowance = 0n;
        if (fromToken.address.toLowerCase() !== ZERO) {
          allowance = await publicClient.readContract({
            address: fromToken.address as Address, abi: erc20Abi, functionName: "allowance",
            args: [walletAddress as Address, ROUTER]
          }).catch(() => 0n);
        }
        if (fromToken.address.toLowerCase() === ZERO || allowance >= parsedAmountIn) throw simError;
        setPhase("approving");
        setStatus(`Approve ${fromToken.symbol} in your wallet…`);
        const approveHash = await walletClient.writeContract({
          address: fromToken.address as Address, abi: erc20Abi, functionName: "approve",
          args: [ROUTER, parsedAmountIn], account: walletAddress as Address
        });
        const approveReceipt = await publicClient.waitForTransactionReceipt({ hash: approveHash });
        if (approveReceipt.status !== "success") throw new Error("The approval transaction failed — the swap was cancelled.");
        setPhase("simulating");
        setStatus("Simulating…");
        await simulate();
      }
      setPhase("confirming");
      setStatus("Confirm swap in your wallet…");
      const hash = await walletClient.writeContract({
        address: ROUTER, abi: routerAbi, functionName: "swapExactIn",
        args: [params], account: walletAddress as Address, value
      });
      setTxHash(hash);
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") {
        throw new Error("The swap transaction failed on-chain — no tokens were exchanged.");
      }
      setPhase("done");
      setStatus(
        `Swapped ${fmtAmount(parsedAmountIn, fromDecimals)} ${fromToken.symbol} → ` +
        `~${fmtAmount(quoteOut, toDecimals)} ${toToken.symbol}.`
      );
    } catch (error) {
      console.error("[SWAP ERROR]", error);
      setPhase("error");
      const message = error instanceof Error ? error.message : "Swap failed.";
      setStatus(
        /user rejected|denied/i.test(message)
          ? "Cancelled in wallet — nothing was sent."
          : `Swap couldn't execute — this pool may have no ${fromToken.symbol} → ${toToken.symbol} ` +
            `liquidity right now (thin pools revert on sell). Nothing was sent. (${message.slice(0, 140)})`
      );
    }
  };

  const busy = phase === "simulating" || phase === "approving" || phase === "confirming";
  const sameToken = fromToken.address.toLowerCase() === toToken.address.toLowerCase();
  const buttonLabel = !walletAddress
    ? "Connect wallet"
    : sameToken
      ? "Pick two different tokens"
      : knownNonRoutable
        ? "No direct pool for this pair"
        : !parsedAmountIn
          ? "Enter an amount"
          : quoting
            ? "Getting quote…"
            : quoteOut === null
              ? "No quote available"
              : phase === "approving"
                ? "Approve in wallet…"
                : phase === "simulating"
                  ? "Simulating…"
                  : phase === "confirming"
                    ? "Confirm in wallet…"
                    : phase === "done"
                      ? "Swap again"
                      : phase === "error"
                        ? "Retry swap"
                        : variant === "detail" && initialTarget
                          ? `${toToken.address.toLowerCase() === initialTarget.address.toLowerCase() ? "Buy" : "Sell"} ${initialTarget.symbol}`
                          : `Swap ${fromToken.symbol} → ${toToken.symbol}`;

  const tokenButton = (t: SwapToken, side: "from" | "to") => (
    <button type="button" className="swap-token-button" onClick={() => { setPickerSide(pickerSide === side ? null : side); setSearch(""); }}>
      {t.logo
        ? <img className="swap-token-logo" src={t.logo} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
        : <span className="quote-initial">{t.symbol.slice(0, 1)}</span>}
      <b>{t.symbol}</b>
      {isOfficialTraxToken(t.address) ? <OfficialBadge compact /> : tokenNotOfficial(t) ? <NotOfficialBadge compact /> : null}
      <span className="quote-change">{pickerSide === side ? "Close" : "Change"}</span>
    </button>
  );

  const balanceLine = (t: SwapToken) => {
    if (!walletAddress) return null;
    const bal = balances[t.address.toLowerCase()];
    return (
      <span className="swap-balance">
        Balance: {bal === undefined ? "…" : `${fmtAmount(bal, decimalsOf(t))} ${t.symbol}`}
      </span>
    );
  };

  const detailBuy = variant === "detail" && initialTarget
    ? toToken.address.toLowerCase() === initialTarget.address.toLowerCase()
    : true;
  const setDetailSide = (buy: boolean) => { if (buy !== detailBuy) flip(); };

  const card = (
      <div className="swap-card">
        {variant === "detail" && initialTarget && (
          <>
            <div className="detail-trade-tabs" role="tablist" aria-label="Buy or sell">
              <button type="button" role="tab" aria-selected={detailBuy}
                className={detailBuy ? "detail-trade-tab active buy" : "detail-trade-tab"}
                onClick={() => setDetailSide(true)}>Buy</button>
              <button type="button" role="tab" aria-selected={!detailBuy}
                className={!detailBuy ? "detail-trade-tab active sell" : "detail-trade-tab"}
                onClick={() => setDetailSide(false)}>Sell</button>
            </div>
            <div className="detail-paywith">
              <span>{detailBuy ? "Pay with" : "You sell"}</span>
              {tokenButton(fromToken, "from")}
            </div>
          </>
        )}
        <div className="swap-box">
          <div className="swap-box-head"><span>You pay</span>{balanceLine(fromToken)}</div>
          <div className="swap-box-row">
            {variant !== "detail" && tokenButton(fromToken, "from")}
            <input
              className="swap-amount"
              type="number" min="0" step="any" inputMode="decimal"
              placeholder="0.0" value={amountIn}
              onChange={(e) => { setAmountIn(e.target.value); setPhase("idle"); setStatus(""); }}
              aria-label="Amount you pay"
            />
            <button type="button" className="swap-max" onClick={setMax} disabled={!walletAddress}>MAX</button>
          </div>
        </div>

        {variant !== "detail" && (
        <div className="swap-flip-row">
          <button type="button" className="swap-flip" onClick={flip} aria-label="Flip swap direction">
            <ArrowDownUp size={17} />
          </button>
        </div>
        )}

        <div className="swap-box">
          <div className="swap-box-head"><span>You receive · estimated</span>{balanceLine(toToken)}</div>
          <div className="swap-box-row">
            {variant === "detail" ? (
              <span className="swap-token-button static">
                {toToken.logo
                  ? <img className="swap-token-logo" src={toToken.logo} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                  : <span className="quote-initial">{toToken.symbol.slice(0, 1)}</span>}
                <b>{toToken.symbol}</b>
                {isOfficialTraxToken(toToken.address) ? <OfficialBadge compact /> : tokenNotOfficial(toToken) ? <NotOfficialBadge compact /> : null}
              </span>
            ) : tokenButton(toToken, "to")}
            <input
              className="swap-amount" type="text" readOnly placeholder="0.0"
              value={quoting ? "…" : quoteOut !== null ? fmtAmount(quoteOut, toDecimals) : ""}
              aria-label="Estimated amount you receive"
            />
          </div>
        </div>

        {pickerSide && (
          <div className="quote-picker swap-picker">
            <div className="swap-search-row">
              <Search size={15} />
              <input
                className="quote-search" type="search" autoFocus
                placeholder="Search symbol, name, or paste a contract address…"
                value={search} onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <div className="quote-picker-scroll">
              {pasteLoading && <p className="config-message">Looking up that contract…</p>}
              {pasteResult && (
                <div className="quote-category">
                  <span className="quote-category-label">Pasted CA</span>
                  <div className="segmented wrap">
                    <button type="button" className="segment" onClick={() => pickToken(pasteResult)}>
                      {pasteResult.logo
                        ? <img className="segment-logo" src={pasteResult.logo} alt="" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                        : <span className="quote-initial small">{pasteResult.symbol.slice(0, 1)}</span>}
                      {pasteResult.symbol}
                      {isOfficialTraxToken(pasteResult.address) ? <OfficialBadge compact /> : tokenNotOfficial(pasteResult) ? <NotOfficialBadge compact /> : null}
                    </button>
                  </div>
                </div>
              )}
              {[...new Set(filteredTokens.map((t) => t.group))].map((group) => (
                <div key={group} className="quote-category">
                  <span className="quote-category-label">{group}</span>
                  <div className="segmented wrap">
                    {filteredTokens.filter((t) => t.group === group).map((t) => (
                      <button
                        key={t.address} type="button"
                        className={
                          t.address.toLowerCase() === (pickerSide === "from" ? fromToken : toToken).address.toLowerCase()
                            ? "segment active" : "segment"
                        }
                        onClick={() => pickToken(t)}
                        title={t.name ? `${t.name} · ${t.address}` : t.address}
                      >
                        {t.logo
                          ? <img className="segment-logo" src={t.logo} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                          : <span className="quote-initial small">{t.symbol.slice(0, 1)}</span>}
                        {t.symbol}
                        {isOfficialTraxToken(t.address) ? <OfficialBadge compact /> : tokenNotOfficial(t) ? <NotOfficialBadge compact /> : null}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              {!filteredTokens.length && !pasteResult && !pasteLoading && (
                <p className="config-message">No token matches “{search}”. Paste a full contract address to add it.</p>
              )}
            </div>
          </div>
        )}

        {routableHint && (
          <div className="launch-status">
            <span>
              {routableHint.token.symbol} trades against {routableHint.quoteSymbol} on Montra — there is no direct{" "}
              {fromToken.symbol}/{toToken.symbol} pool.{" "}
              <button
                type="button" className="retry-button"
                onClick={() => {
                  const quote = tokens.find((t) => t.address.toLowerCase() === routableHint.quoteAddress) ?? {
                    address: routableHint.quoteAddress, symbol: routableHint.quoteSymbol,
                    logo: quoteLogo(routableHint.quoteAddress), group: "Quote"
                  };
                  if (routableHint.token.address.toLowerCase() === fromToken.address.toLowerCase()) setToToken(quote);
                  else setFromToken(quote);
                }}
              >
                Swap {routableHint.token.symbol} ↔ {routableHint.quoteSymbol}
              </button>
            </span>
          </div>
        )}

        {quoteOut !== null && parsedAmountIn !== null && (
          <div className="launch-summary" aria-label="Swap quote">
            <span className="summary-chip">Rate <b>1 {fromToken.symbol} ≈ {fmtAmount((quoteOut * parseUnits("1", fromDecimals)) / parsedAmountIn, toDecimals)} {toToken.symbol}</b></span>
            {impactPct !== null && <span className="summary-chip">Price impact <b>~{impactPct.toFixed(2)}%</b></span>}
            {minOut !== null && <span className="summary-chip">Min received <b>{fmtAmount(minOut, toDecimals)} {toToken.symbol}</b></span>}
          </div>
        )}

        {variant === "detail" && (
          <div className="detail-route" aria-label="Route">
            <div className="detail-route-row">
              <span>You receive</span>
              <b>{quoteOut !== null ? `${fmtAmount(quoteOut, toDecimals)} ${toToken.symbol}` : "—"}</b>
            </div>
            <div className="detail-route-row">
              <span>Min received</span>
              <b>{minOut !== null ? `${fmtAmount(minOut, toDecimals)} ${toToken.symbol}` : "—"}</b>
            </div>
            <div className="detail-route-row">
              <span>Route · 1 pool</span>
              <b>{fromToken.symbol} → {toToken.symbol}{impactPct !== null ? ` · impact ~${impactPct.toFixed(2)}%` : ""}</b>
            </div>
            <p className="config-message">
              Direct Montra pool only — {initialTarget?.symbol} trades against {detailBuy ? fromToken.symbol : toToken.symbol}.
              Multi-hop routes (e.g. via HYPE) are not executed here.
            </p>
          </div>
        )}

        <div className="config-group">
          <span className="config-group-label">Slippage tolerance</span>
          <div className="segmented">
            {[0.5, 1, 3].map((v) => (
              <button
                key={v} type="button"
                className={customSlippage.trim() === "" && slippage === v ? "segment active" : "segment"}
                onClick={() => { setSlippage(v); setCustomSlippage(""); }}
              >
                {v}%
              </button>
            ))}
            <input
              className="swap-slippage-custom" type="number" min="0.1" max="50" step="0.1"
              placeholder="Custom %" value={customSlippage}
              onChange={(e) => setCustomSlippage(e.target.value)}
              aria-label="Custom slippage in percent"
            />
          </div>
          <p className="config-message">Your swap reverts instead of executing if the price moves against you by more than this.</p>
        </div>

        {quoteError && <div className="launch-status error"><span>{quoteError}</span></div>}
        {(status || txHash) && (
          <div className={"launch-status" + (phase === "error" ? " error" : phase === "done" ? " success" : "")}>
            <span>
              {phase === "done" && <Check size={13} />} {status}
              {txHash && (
                <> · <a href={`${EXPLORER}/tx/${txHash}`} target="_blank" rel="noreferrer">View transaction ↗</a></>
              )}
            </span>
          </div>
        )}

        <div className="form-actions">
          <button
            className="primary-button" type="button" onClick={handleSwap}
            disabled={busy || (Boolean(walletAddress) && (sameToken || knownNonRoutable || !parsedAmountIn || quoting || quoteOut === null))}
          >
            {buttonLabel}
          </button>
        </div>
        <p className="config-message">
          Quotes come live from the Montra router contract — the same pools the Montra app trades.
          Simulation runs before your wallet is asked to confirm; thin pools can revert on sell, and the swap
          then simply doesn't execute.
        </p>
      </div>
  );

  if (embedded) return card;
  return (
    <section className="section swap-section" id="swap">
      <div className="section-heading">
        <div><div className="eyebrow">TRADE ON MONTRA POOLS</div><h2>Swap.</h2></div>
        <p>Live quotes from the Montra router on Elysium. A token trades against its own quote asset — pick the pair, simulate, then confirm in your wallet.</p>
      </div>
      {card}
    </section>
  );
}
