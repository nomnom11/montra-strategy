import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LaunchConfigPanel, { type LaunchConfigSummary } from "./LaunchConfigPanel";
import YourLaunches, { type LocalLaunch } from "./YourLaunches";
import ExploreTokens from "./ExploreTokens";
import SwapPanel, { type SwapTarget } from "./SwapPanel";
import ClaimFeesPanel from "./ClaimFeesPanel";
import TokenDetail from "./TokenDetail";
import DocsPage from "./DocsPage";
import { uploadLogoImage, uploadMetadataJson } from "./metadata";
import {
  NotOfficialBadge,
  TRAX_CREATOR_FEE_SHARE_BPS,
  TRAX_PLATFORM_FEE_SHARE_BPS,
  TRAX_PLATFORM_WALLET,
  isOfficialTraxDeployer,
  isTraxNamed
} from "./traxBadge";
import { createPublicClient, createWalletClient, custom, defineChain, http, parseAbi, type Address, type Hex } from "viem";
import { runLaunchPreflight, type LaunchChoice, type LaunchParams } from "./LaunchPreflight";
import { approveQuoteToken, executeLaunch, parseQuoteAmount } from "./LaunchExecution";

type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  on?: (event: string, handler: (...args: never[]) => void) => void;
  removeListener?: (event: string, handler: (...args: never[]) => void) => void;
  providers?: Eip1193Provider[];
  isOkxWallet?: boolean;
  isOKXWallet?: boolean;
};

const WALLET_STORAGE_KEY = "montra-strategy.wallet.v1";

type SavedWallet = { address: string; rdns?: string };

function readSavedWallet(): SavedWallet {
  try {
    const raw = window.localStorage.getItem(WALLET_STORAGE_KEY);
    if (!raw) return { address: "" };
    const parsed = JSON.parse(raw);
    return { address: parsed.address ?? "", rdns: parsed.rdns };
  } catch { return { address: "" }; }
}

function persistWallet(address: string, rdns?: string) {
  try {
    if (address) {
      const prev = readSavedWallet();
      window.localStorage.setItem(
        WALLET_STORAGE_KEY,
        JSON.stringify({ address, rdns: rdns ?? prev.rdns })
      );
    } else window.localStorage.removeItem(WALLET_STORAGE_KEY);
  } catch { /* storage unavailable */ }
}

// EIP-6963 provider discovery: remember WHICH wallet the user connected
// with (rdns), so auto-reconnect asks that wallet — not whichever
// extension happens to win window.ethereum. Asking the wrong wallet
// returns no accounts and used to wipe persistence, forcing a manual
// Connect after every refresh.
type ProviderDetail = {
  info: { uuid: string; name: string; rdns?: string };
  provider: Eip1193Provider;
};
const discoveredProviders: ProviderDetail[] = [];
let discoveryStarted = false;
function ensureProviderDiscovery() {
  if (discoveryStarted || typeof window === "undefined") return;
  discoveryStarted = true;
  window.addEventListener("eip6963:announceProvider", (event: Event) => {
    const detail = (event as CustomEvent<ProviderDetail>).detail;
    if (detail?.provider && !discoveredProviders.some((d) => d.info.uuid === detail.info.uuid)) {
      discoveredProviders.push(detail);
    }
  });
  window.dispatchEvent(new Event("eip6963:requestProvider"));
}
function providerRdns(provider: Eip1193Provider): string | undefined {
  ensureProviderDiscovery();
  const found = discoveredProviders.find((d) => d.provider === provider);
  if (found) return found.info.rdns;
  if (window.okxwallet === provider) return "com.okex.wallet";
  return undefined;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
    okxwallet?: Eip1193Provider;
  }
}

function getWalletProvider(preferredRdns?: string): Eip1193Provider | undefined {
  ensureProviderDiscovery();
  const rdns = preferredRdns ?? readSavedWallet().rdns;
  if (rdns) {
    const match = discoveredProviders.find((d) => d.info.rdns === rdns);
    if (match) return match.provider;
    if (rdns === "com.okex.wallet" && window.okxwallet) return window.okxwallet;
  }
  if (window.okxwallet) return window.okxwallet;
  const providers = window.ethereum?.providers;
  const okxProvider = providers?.find(
    (provider) => provider.isOkxWallet || provider.isOKXWallet
  );
  return okxProvider ?? window.ethereum ?? discoveredProviders[0]?.provider;
}
import {
  ArrowRight, ArrowUpRight, Check, ExternalLink, Menu, ShieldCheck, Sparkles, Wallet, X
} from "lucide-react";

type TokenForm = {
  name: string;
  symbol: string;
  description: string;
  website: string;
  twitter: string;
};

const initialForm: TokenForm = {
  name: "",
  symbol: "",
  description: "",
  website: "",
  twitter: ""
};

type Page =
  | "create" | "markets" | "your-launches"
  | "swap" | "claim-fees" | "docs" | "token";
type Route = { page: Page; token?: string; anchor?: string };

// Hash routing: one page per menu, shareable deep links, old anchors kept
// as aliases (#explore -> Markets, #create-token -> Create).
function parseRoute(hash: string): Route {
  const h = hash.replace(/^#\/?/, "");
  const token = h.match(/^token\/(0x[0-9a-fA-F]{40})$/);
  if (token) return { page: "token", token: token[1] };
  if (h === "docs" || h.startsWith("docs-")) return { page: "docs", anchor: h === "docs" ? undefined : h };
  switch (h) {
    case "":
    case "home":
    case "markets":
    case "explore":
      return { page: "markets" };
    case "how-it-works":
    case "about":
      return { page: "markets", anchor: h };
    case "create":
    case "create-token":
      return { page: "create" };
    case "your-launches":
      return { page: "your-launches" };
    case "swap":
      return { page: "swap" };
    case "claim-fees":
      return { page: "claim-fees" };
    default:
      return { page: "markets" };
  }
}

// Platform stats: OUR numbers only — tokens launched through Montra
// TRAX (splitter fee recipients include the platform wallet; new launches 99/1).
// Seeded with the platform launches verified on-chain 14 Dec 2026 so first
// paint is instant; an incremental splitter-init log scan from the seed
// block (cached in localStorage) runs every minute and picks up new
// launches live, and token details refresh on the same cadence with
// cache: "no-store" so numbers never sit on a stale browser copy.
const PLATFORM_WALLET = TRAX_PLATFORM_WALLET;
const SPLITTER_INIT_TOPIC =
  "0xd5070c73182c83e7d6d77fa17c41798eed9244146e6d8da29e93de4ed64b6b4f" as Hex;
const PLATFORM_SEED_BLOCK = 24590490n;
const PLATFORM_SEED: Array<{ splitter: string; token: string }> = [
  { splitter: "0x2d9a077f8d8e2d1b7aa0ba9769f7725258d3c02b", token: "0x18e1507b54f8658412112e87a05100d9ff5b78dd" },
  { splitter: "0x8e0ca8fc2a2988b968b6354f7b046342bd0637bd", token: "0x64b41adfd8c7a9751ca4ddee58d35c75d5841c69" },
  { splitter: "0x56c8b28833246caec070afa2184e2c7c1e43e87c", token: "0x178ec00b55ef300ad8f63f4c234294250625a681" },
  { splitter: "0x0bad3ef21cfe165230bc76aa58b9301d6e3d4ae2", token: "0x2becb7014aaf7139d6202cb6b2c360dad4f03440" },
  { splitter: "0x60e15000396da69d0d42549286d7245a783773e0", token: "0x1c90c4bd051d4389e9e2e5dcae1cbf59410316f8" },
  { splitter: "0xd59611681d30f66a7b72e71e0cacff5ea352aff4", token: "0x46e2bc0d3955c9869691454cffda0545c9ad588a" },
  { splitter: "0x7dbe65eb3028a6adef1672e9de86f73bfc5568b6", token: "0x1eac9849bc782bc0fd37e271a013fc20a9776bb3" },
  { splitter: "0x95b2cc4d4c7490a4a95f8833883a17c9eff97d3d", token: "0xc4a4bbbf659567aa0277796b43554c5e9a8564d6" },
  { splitter: "0x6c6a30d5993e19012d7b58f1767cc10cb134b6c9", token: "0x5e0cc12ca89ae57ef2c27ff7b77a39d143d8e2a7" },
  { splitter: "0xd11b237b218efb66419376e849af1424757d068e", token: "0xae5716d840e8078410189807c515ee6503a55498" },
];

type PlatformStatsData = {
  tokens: number;
  volume24hUsd: number;
  feesGeneratedUsd: number;
  feesClaimedUsd: number;
  trades: number;
};

function PlatformStats() {
  const [stats, setStats] = useState<PlatformStatsData | null>(null);
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  useEffect(() => {
    let cancelled = false;
    const cacheKey = "montra-strategy.platformStats.v1";
    let hits = [...PLATFORM_SEED];
    let scannedBlock = PLATFORM_SEED_BLOCK;
    try {
      const raw = window.localStorage.getItem(cacheKey);
      if (raw) {
        const cached = JSON.parse(raw) as { block: string; hits: typeof hits };
        if (Array.isArray(cached.hits)) {
          const known = new Set(hits.map((h) => h.splitter.toLowerCase()));
          for (const h of cached.hits) {
            if (h?.splitter && h?.token && !known.has(h.splitter.toLowerCase())) {
              hits.push(h);
              known.add(h.splitter.toLowerCase());
            }
          }
        }
        if (cached.block && BigInt(cached.block) > scannedBlock) {
          scannedBlock = BigInt(cached.block);
        }
      }
    } catch { /* storage unavailable */ }

    const loadDetails = async () => {
      const details = await Promise.all(
        hits.map(async (h) => {
          try {
            // No cache-busting query param: the Montra API rejects
            // unrecognized keys with HTTP 400, which zeroed the stats.
            const r = await fetch(
              `https://api.montramarkets.xyz/api/tokens/${h.token.toLowerCase()}`,
              { cache: "no-store" }
            );
            return r.ok ? await r.json() : null;
          } catch { return null; }
        })
      );
      if (cancelled) return;
      // A failed refresh must never wipe good numbers back to zero.
      if (details.every((d) => !d)) return;
      let volume24hUsd = 0, feesGeneratedUsd = 0, feesClaimedUsd = 0, trades = 0;
      for (const d of details) {
        if (!d) continue;
        volume24hUsd += d.volume24hUsd ?? 0;
        trades += d.swaps ?? d.stats?.swaps ?? 0;
        const dec = d.quote?.decimals ?? 18;
        const usd = d.quote?.usd ?? 0;
        feesGeneratedUsd += (Number(d.stats?.creatorFees ?? 0) / 10 ** dec) * usd;
        feesClaimedUsd += (Number(d.stats?.creatorClaimed ?? 0) / 10 ** dec) * usd;
      }
      setStats({ tokens: hits.length, volume24hUsd, feesGeneratedUsd, feesClaimedUsd, trades });
      setUpdatedAt(new Date());
    };

    let scanning = false;
    const scanNew = async () => {
      if (scanning || cancelled) return;
      scanning = true;
      try {
        const chain = defineChain({
          id: 99901, name: "Elysium",
          nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
          rpcUrls: { default: { http: ["https://rpc.elysium.kinetiq.xyz"] } }
        });
        const client = createPublicClient({ chain, transport: http("https://rpc.elysium.kinetiq.xyz") });
        const head = await client.getBlockNumber();
        const abi = parseAbi(["function token() view returns (address)"]);
        let changed = false;
        // Chunked scan: a single getLogs over a long range can fail or time
        // out in the browser, which would freeze the stats forever.
        while (!cancelled && scannedBlock < head) {
          const toBlock = scannedBlock + 50_000n > head ? head : scannedBlock + 50_000n;
          const logs = await client.getLogs({
            fromBlock: scannedBlock + 1n, toBlock, topics: [SPLITTER_INIT_TOPIC]
          } as never);
          const seen = new Set(hits.map((h) => h.splitter.toLowerCase()));
          const seenTokens = new Set(hits.map((h) => h.token.toLowerCase()));
          for (const log of logs as Array<{ address: string; data: string }>) {
            if (seen.has(log.address.toLowerCase())) continue;
            if (!log.data.toLowerCase().includes(PLATFORM_WALLET.slice(2))) continue;
            try {
              const token = await client.readContract({
                address: log.address as Address, abi, functionName: "token"
              }) as string;
              if (seenTokens.has(token.toLowerCase())) continue;
              hits.push({ splitter: log.address, token });
              seen.add(log.address.toLowerCase());
              seenTokens.add(token.toLowerCase());
              changed = true;
            } catch { /* skip unreadable splitter */ }
          }
          scannedBlock = toBlock;
          try {
            window.localStorage.setItem(cacheKey, JSON.stringify({ block: scannedBlock.toString(), hits }));
          } catch { /* storage unavailable */ }
        }
        if (changed && !cancelled) loadDetails();
      } catch { /* keep current numbers; next 1-minute tick retries */ }
      finally { scanning = false; }
    };

    loadDetails();
    const scanTimer = window.setTimeout(scanNew, 1000);
    const poll = window.setInterval(() => {
      if (document.hidden) return;
      loadDetails();
      scanNew();
    }, 60_000);
    const onVisible = () => { if (!document.hidden) { loadDetails(); scanNew(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearTimeout(scanTimer);
      window.clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const usd = (n?: number) =>
    n === undefined || !Number.isFinite(n)
      ? "—"
      : n >= 1_000_000
        ? `$${(n / 1_000_000).toFixed(2)}M`
        : n >= 1000
          ? `$${(n / 1000).toFixed(1)}K`
          : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const cells = stats
    ? [
        { label: "Volume 24h", value: usd(stats.volume24hUsd), sub: "platform launches" },
        { label: "Creator & platform fees", value: usd(stats.feesGeneratedUsd), sub: `${usd(stats.feesClaimedUsd)} claimed · creator/platform split` },
        { label: "Tokens launched", value: String(stats.tokens), sub: "via TRAX" },
        { label: "Trades", value: stats.trades.toLocaleString("en-US"), sub: "all time · platform tokens" },
      ]
    : null;
  return (
    <section className="platform-stats" aria-label="TRAX platform statistics">
      <div className="eyebrow platform-stats-eyebrow">
        ON TRAX{updatedAt ? ` · updated ${updatedAt.toLocaleTimeString("en-GB")} · auto-refresh 1 min` : ""}
      </div>
      <div className="global-stats">
        {cells
          ? cells.map((c) => (
              <div key={c.label} className="global-stat">
                <span className="global-stat-label">{c.label}</span>
                <strong className="global-stat-value">{c.value}</strong>
                <span className="global-stat-sub">{c.sub}</span>
              </div>
            ))
          : [0, 1, 2, 3].map((i) => (
              <div key={i} className="global-stat" aria-hidden="true">
                <span className="skeleton global-stat-skeleton-label" />
                <span className="skeleton global-stat-skeleton-value" />
                <span className="skeleton global-stat-skeleton-sub" />
              </div>
            ))}
      </div>
    </section>
  );
}

function App() {
  const [form, setForm] = useState<TokenForm>(initialForm);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [logoName, setLogoName] = useState("");
  const [logoPreview, setLogoPreview] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [imageUri, setImageUri] = useState("");
  const [metadataUri, setMetadataUri] = useState("");
  const [uploadState, setUploadState] = useState<"idle" | "uploading" | "ready" | "error">("idle");
  const [uploadError, setUploadError] = useState("");
  const [uploadedKey, setUploadedKey] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);
  const uploadSeq = useRef(0);
  const [walletAddress, setWalletAddress] = useState(() => readSavedWallet().address);
  const [swapTarget, setSwapTarget] = useState<SwapTarget | null>(null);
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onHash = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  // Each menu is its own page: reset scroll on page change; in-page anchors
  // (docs sections, how-it-works, about) scroll to their section instead.
  const page = route.page;
  const anchor = route.anchor;
  useEffect(() => {
    if (anchor) {
      const el = document.getElementById(anchor);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
        return;
      }
    }
    window.scrollTo(0, 0);
  }, [page, anchor, route.token]);
  useEffect(() => { setMobileMenu(false); }, [page]);

  // Per-token swap modal: Escape closes, body scroll locks while open so the
  // list underneath keeps its scroll position.
  useEffect(() => {
    if (!swapTarget) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSwapTarget(null); };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [swapTarget]);
  const [walletStatus, setWalletStatus] = useState("Not connected");
  const [launchConfig, setLaunchConfig] = useState<LaunchConfigSummary | null>(null);
  const [firstBuyInput, setFirstBuyInput] = useState("0");
  const [approvalStatus, setApprovalStatus] = useState("");
  const [preflightStatus, setPreflightStatus] = useState("");
  const [, setPreparedLaunch] = useState<{ params: LaunchParams; factoryAddress: Address; expectedConfig: { baseSupply: bigint; totalFeePips: bigint; quoteAddress: Address }; choice: LaunchChoice } | null>(null);
  const [launchPhase, setLaunchPhase] = useState<"idle" | "approving" | "simulating" | "confirming" | "done" | "error">("idle");
  const [launchStatus, setLaunchStatus] = useState("");
  const [transactionHash, setTransactionHash] = useState("");
  const [launchedToken, setLaunchedToken] = useState("");
  const [localLaunches, setLocalLaunches] = useState<LocalLaunch[]>(() => {
    try {
      const raw = window.localStorage.getItem("montra-strategy.launches.v1");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const handleLaunchConfigSelection = useCallback((config: LaunchConfigSummary | null) => {
    setLaunchConfig(config);
    setPreflightStatus("");
    setPreparedLaunch(null);
    setApprovalStatus("");
    setLaunchPhase("idle");
    setLaunchStatus("");
  }, []);

  const isUploading = uploadState === "uploading";
  const metadataKey = useMemo(
    () =>
      JSON.stringify({
        name: form.name.trim(),
        symbol: form.symbol.trim(),
        description: form.description.trim(),
        website: form.website.trim(),
        twitter: form.twitter.trim(),
        image: imageUri
      }),
    [form, imageUri]
  );
  const metadataReady =
    Boolean(metadataUri) && uploadedKey === metadataKey && !isUploading;

  const canPreview = useMemo(
    () =>
      form.name.trim().length > 0 &&
      form.symbol.trim().length > 0 &&
      Boolean(logoFile) &&
      Boolean(imageUri) &&
      metadataReady,
    [form.name, form.symbol, logoFile, imageUri, metadataReady]
  );

  const update = (key: keyof TokenForm, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setPreflightStatus("");
    setPreparedLaunch(null);
    setLaunchPhase("idle");
    setLaunchStatus("");
  };

  // Logo uploads automatically the moment a file is chosen — no extra button.
  const handleLogoSelect = async (file: File | null) => {
    const seq = ++uploadSeq.current;
    setLogoFile(file);
    setLogoName(file?.name ?? "");
    setLogoPreview(file ? URL.createObjectURL(file) : "");
    setImageUri("");
    setMetadataUri("");
    setUploadedKey("");
    setUploadError("");
    if (!file) {
      setUploadState("idle");
      return;
    }
    setUploadState("uploading");
    try {
      const uri = await uploadLogoImage(file);
      if (uploadSeq.current !== seq) return;
      setImageUri(uri);
      // Metadata follows automatically via the effect below once
      // name + symbol are present; until then the logo is simply ready.
      setUploadState("ready");
    } catch (error) {
      if (uploadSeq.current !== seq) return;
      setUploadState("error");
      setUploadError(error instanceof Error ? error.message : "Logo upload failed.");
    }
  };

  const retryUpload = () => {
    if (!imageUri && logoFile) {
      void handleLogoSelect(logoFile);
    } else {
      setUploadedKey("");
      setUploadError("");
      setUploadState("idle");
      setRetryNonce((n) => n + 1);
    }
  };

  // Metadata uploads automatically (debounced) whenever the logo and the
  // token fields are ready, and re-uploads if any of them change.
  useEffect(() => {
    if (!imageUri || !form.name.trim() || !form.symbol.trim()) return;
    if (uploadedKey === metadataKey && metadataUri) return;
    const seq = ++uploadSeq.current;
    const timer = window.setTimeout(async () => {
      setUploadState("uploading");
      setUploadError("");
      try {
        const uri = await uploadMetadataJson(
          {
            name: form.name.trim(),
            symbol: form.symbol.trim(),
            description: form.description.trim(),
            website: form.website.trim(),
            twitter: form.twitter.trim()
          },
          imageUri
        );
        if (uploadSeq.current !== seq) return;
        setMetadataUri(uri);
        setUploadedKey(metadataKey);
        setUploadState("ready");
      } catch (error) {
        if (uploadSeq.current !== seq) return;
        setUploadState("error");
        setUploadError(error instanceof Error ? error.message : "Metadata upload failed.");
      }
    }, 700);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [metadataKey, imageUri, uploadedKey, retryNonce]);

  // Direct launch: one click runs simulation -> (quote approval if needed)
  // -> wallet confirmation -> broadcast. No review step.
  const approveQuoteIfNeeded = async () => {
    if (!walletAddress || !launchConfig) {
      throw new Error("Connect your wallet and pick a configuration first.");
    }
    if (launchConfig.quoteAddress.toLowerCase() === "0x0000000000000000000000000000000000000000") {
      return; // HYPE needs no ERC20 approval.
    }
    const firstBuyValue = firstBuyInput.trim() || "0";
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(firstBuyValue) || (firstBuyValue.includes(".") && firstBuyValue.split(".")[1].length > 18)) {
      throw new Error("First Buy must be a non-negative number with at most 18 decimals.");
    }
    const amount = await parseQuoteAmount(firstBuyValue, launchConfig.quoteAddress as Address);
    if (amount <= 0n) return;
    const provider = getWalletProvider();
    if (!provider) throw new Error("Wallet not found.");
    setLaunchPhase("approving");
    setApprovalStatus(`Approve ${launchConfig.quote} in your wallet…`);
    const result = await approveQuoteToken(
      provider,
      walletAddress as Address,
      amount,
      {
        baseSupply: launchConfig.baseSupply,
        totalFeePips: launchConfig.totalFeePips,
        quoteAddress: launchConfig.quoteAddress as Address
      }
    );
    setApprovalStatus(result.alreadyApproved
      ? `${launchConfig.quote} allowance is sufficient.`
      : `${launchConfig.quote} approved. Transaction: ` + result.transactionHash);
  };

  const runPreflight = async () => {
    if (!walletAddress || !launchConfig || !metadataUri || !imageUri) {
      throw new Error("Complete the token details, configuration, and wallet connection first.");
    }
    const provider = getWalletProvider();
    if (!provider) throw new Error("Wallet not found.");
    setLaunchPhase("simulating");
    setPreflightStatus("Simulating…");

    const walletClient = createWalletClient({
      chain: defineChain({
        id: 99901,
        name: "Elysium",
        nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
        rpcUrls: { default: { http: ["https://rpc.montramarkets.xyz"] } }
      }),
      transport: custom(provider as any)
    });

    const chainId = await walletClient.getChainId();
    if (chainId !== 99901) {
      throw new Error("Your wallet must be on the Elysium network (Chain ID 99901).");
    }

    const zeroHash = ("0x" + "0".repeat(64)) as Hex;
    const salt = ("0x" + Array.from(
      crypto.getRandomValues(new Uint8Array(32)),
      (byte) => byte.toString(16).padStart(2, "0")
    ).join("")) as Hex;

    const firstBuyValue = firstBuyInput.trim() || "0";
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(firstBuyValue) || (firstBuyValue.includes(".") && firstBuyValue.split(".")[1].length > 18)) throw new Error("First Buy must be a non-negative number with at most 18 decimal places.");
    const firstBuyAmount = await parseQuoteAmount(firstBuyValue, launchConfig.quoteAddress as Address);

    const params: LaunchParams = {
      name: form.name.trim(),
      symbol: form.symbol.trim(),
      metadataURI: metadataUri,
      profile: {
        logo: imageUri,
        description: form.description.trim(),
        socials: {
          telegram: "",
          twitter: form.twitter.trim(),
          discord: "",
          website: form.website.trim(),
          extra: ""
        }
      },
      configId: 0n,
      supply: 0n,
      salt,
      // Platform split: 1% of creator fees to the TRAX platform wallet,
      // 99% stays with the launching creator.
      feeRecipients: [walletAddress as Address, TRAX_PLATFORM_WALLET as Address],
      feeShares: [TRAX_CREATOR_FEE_SHARE_BPS, TRAX_PLATFORM_FEE_SHARE_BPS],
      firstBuyAmount,
      firstBuyMinOut: 0n,
      permit: {
        deadline: 0n,
        v: 0,
        r: zeroHash,
        s: zeroHash
      }
    };

    const expectedConfig = {
      baseSupply: launchConfig.baseSupply,
      totalFeePips: launchConfig.totalFeePips,
      quoteAddress: launchConfig.quoteAddress as Address
    };
    const result = await runLaunchPreflight(
      walletAddress as Address,
      params,
      expectedConfig,
      launchConfig.choice
    );
    const prepared = {
      params,
      factoryAddress: result.factoryAddress,
      expectedConfig,
      choice: result.choice
    };
    setPreparedLaunch(prepared);
    setPreflightStatus("");
    return prepared;
  };

  const handleDirectLaunch = async () => {
    if (!walletAddress) {
      await connectWallet();
      return;
    }
    if (!launchConfig || !metadataReady) {
      setLaunchPhase("error");
      setLaunchStatus("Complete the token details and wait for the logo & metadata upload first.");
      return;
    }
    const provider = getWalletProvider();
    if (!provider) {
      setLaunchPhase("error");
      setLaunchStatus("Wallet not found.");
      return;
    }
    setLaunchStatus("");
    setApprovalStatus("");
    setPreflightStatus("");
    setTransactionHash("");
    setLaunchedToken("");
    try {
      // Simulate first: if it fails, no wallet prompt is shown. The only
      // exception is an ERC20 First Buy that still needs allowance — then
      // approve the exact amount and simulate again before launching.
      let prepared;
      try {
        prepared = await runPreflight();
      } catch (simError) {
        const needsApproval =
          launchConfig.quoteAddress.toLowerCase() !== "0x0000000000000000000000000000000000000000" &&
          Number(firstBuyInput.trim() || "0") > 0;
        if (!needsApproval) throw simError;
        setPreflightStatus("Simulating…");
        await approveQuoteIfNeeded();
        prepared = await runPreflight();
      }
      setLaunchPhase("confirming");
      setLaunchStatus("Confirm launch in your wallet…");
      const result = await executeLaunch(
        provider,
        walletAddress as Address,
        prepared.params,
        prepared.factoryAddress,
        prepared.expectedConfig,
        prepared.choice
      );
      setTransactionHash(result.transactionHash);
      setLaunchedToken(result.token);
      const record: LocalLaunch = {
        token: result.token,
        tx: result.transactionHash,
        name: prepared.params.name,
        symbol: prepared.params.symbol,
        quote: launchConfig?.quote ?? "HYPE",
        creator: walletAddress,
        image: imageUri,
        at: Date.now()
      };
      setLocalLaunches((prev) => {
        const next = [record, ...prev.filter((l) => l.token.toLowerCase() !== record.token.toLowerCase())].slice(0, 50);
        try { window.localStorage.setItem("montra-strategy.launches.v1", JSON.stringify(next)); } catch { /* storage unavailable */ }
        return next;
      });
      setLaunchPhase("done");
      setLaunchStatus("Token launched successfully and the contract event was verified.");
      // Go straight to the launched token's page on the TRAX market.
      window.setTimeout(() => {
        if (window.location.hash === "" || window.location.hash.includes("create")) {
          window.location.hash = `token/${result.token}`;
        }
      }, 1500);
    } catch (error) {
      console.error("[LAUNCH ERROR]", error);
      setLaunchPhase("error");
      setLaunchStatus(error instanceof Error ? error.message : "Launch failed.");
    }
  };

  const launchBusy =
    launchPhase === "approving" || launchPhase === "simulating" || launchPhase === "confirming";
  const launchButtonLabel = isUploading
    ? "Uploading logo…"
    : launchPhase === "approving"
      ? "Approve in wallet…"
      : launchPhase === "simulating"
        ? "Simulating…"
        : launchPhase === "confirming"
          ? "Confirm in wallet…"
          : launchPhase === "done"
            ? "Launch successful ✓"
            : launchPhase === "error"
              ? "Retry launch"
              : !walletAddress
                ? "Connect wallet"
                : "Launch token 🚀";

  const connectWallet = async () => {
    const provider = getWalletProvider();
    if (!provider) {
      setWalletStatus("Wallet not detected. Please install an EVM wallet.");
      return;
    }
    try {
      setWalletStatus("Connecting...");
      const elysium = defineChain({
        id: 99901,
        name: "Elysium",
        nativeCurrency: { name: "HYPE", symbol: "HYPE", decimals: 18 },
        rpcUrls: { default: { http: ["https://rpc.montramarkets.xyz"] } }
      });
      const walletClient = createWalletClient({
        chain: elysium,
        transport: custom(provider as any)
      });
      const accounts = await walletClient.requestAddresses();
      const chainId = await walletClient.getChainId();
      setWalletAddress(accounts[0] ?? "");
      persistWallet(accounts[0] ?? "", providerRdns(provider));
      setWalletStatus(chainId === 99901 ? "Connected · Elysium" : "Wrong network · Chain ID " + chainId);
    } catch (error) {
      setWalletStatus(error instanceof Error ? error.message : "Wallet connection cancelled");
    }
  };

  const disconnectWallet = () => {
    persistWallet("");
    setWalletAddress("");
    setWalletStatus("Not connected");
  };

  // Silent auto-reconnect after refresh: the saved address shows as
  // connected immediately, then eth_accounts (never a popup) verifies it
  // against the SAME wallet that was connected before. A locked or
  // slow-injecting wallet returns no accounts at first — retry for a few
  // seconds and NEVER wipe persistence for that; only explicit
  // Disconnect (or the wallet itself reporting no accounts) clears it.
  useEffect(() => {
    let cancelled = false;
    let provider: Eip1193Provider | undefined;
    let listenersAttached = false;
    const onAccountsChanged = (accounts: string[]) => {
      const next = accounts?.[0] ?? "";
      setWalletAddress(next);
      persistWallet(next);
      setWalletStatus(next ? "Connected · Elysium" : "Not connected");
    };
    const onChainChanged = (chainIdHex: string) => {
      const chainId = parseInt(chainIdHex, 16);
      setWalletStatus(chainId === 99901 ? "Connected · Elysium" : "Wrong network · Chain ID " + chainId);
    };
    (async () => {
      const saved = readSavedWallet();
      if (!saved.address) return;
      setWalletAddress(saved.address);
      setWalletStatus("Reconnecting wallet…");
      for (let attempt = 0; attempt < 10 && !cancelled; attempt++) {
        provider = getWalletProvider(saved.rdns);
        if (provider && !listenersAttached) {
          provider.on?.("accountsChanged", onAccountsChanged as never);
          provider.on?.("chainChanged", onChainChanged as never);
          listenersAttached = true;
        }
        if (provider) {
          try {
            const accounts = (await provider.request({ method: "eth_accounts" })) as string[];
            if (cancelled) return;
            if (accounts?.length) {
              const chainIdHex = (await provider.request({ method: "eth_chainId" })) as string;
              const chainId = parseInt(chainIdHex, 16);
              if (cancelled) return;
              setWalletAddress(accounts[0]);
              persistWallet(accounts[0], providerRdns(provider));
              setWalletStatus(chainId === 99901 ? "Connected · Elysium" : "Wrong network · Chain ID " + chainId);
              return;
            }
          } catch { /* wallet locked or not ready yet; keep retrying */ }
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      // Wallet stayed locked/silent: keep the saved address shown as
      // connected; signing actions will prompt the wallet to unlock.
      if (!cancelled) setWalletStatus("Connected · Elysium");
    })();
    return () => {
      cancelled = true;
      provider?.removeListener?.("accountsChanged", onAccountsChanged as never);
      provider?.removeListener?.("chainChanged", onChainChanged as never);
    };
  }, []);

  const openLaunch = () => {
    window.location.hash = "#create";
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#markets" aria-label="TRAX markets">
          <img className="brand-logo" src="/trax-logo.png" alt="TRAX" />
          <span className="brand-word" aria-label="TRAX">TRΛX</span>
        </a>
        <nav className={mobileMenu ? "nav-links open" : "nav-links"}>
          <a href="#markets" className={page === "markets" || page === "token" ? "active" : ""}>Markets</a>
          <a href="#create" className={page === "create" ? "active" : ""}>Create token</a>
          <a href="#your-launches" className={page === "your-launches" ? "active" : ""}>Your launches</a>
          <a href="#swap" className={page === "swap" ? "active" : ""}>Swap</a>
          <a href="#claim-fees" className={page === "claim-fees" ? "active" : ""}>Claim fees</a>
          <a href="#docs" className={page === "docs" ? "active" : ""}>Docs</a>
          <a href="https://x.com/Traxkrdotfun" target="_blank" rel="noreferrer" aria-label="TRAX on X">𝕏</a>
        </nav>
        <div className="nav-actions">
          <span className="network-pill"><i /> Elysium</span>
          <button className="wallet-button" onClick={connectWallet} title={walletStatus}>
            <Wallet size={16} /> {walletAddress ? walletAddress.slice(0, 6) + "..." + walletAddress.slice(-4) : "Connect wallet"}
          </button>
          {walletAddress && (
            <button className="disconnect-button" onClick={disconnectWallet} title="Disconnect wallet">
              Disconnect
            </button>
          )}
          <span className={walletStatus.startsWith("Connected") ? "wallet-status ok" : "wallet-status"} title={walletStatus}>{walletStatus}</span>
          <button className="mobile-menu" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Toggle menu">
            {mobileMenu ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>

      <main>
        {page === "docs" && <DocsPage />}
        {page === "token" && route.token && (
          <TokenDetail
            address={route.token}
            walletAddress={walletAddress}
            onConnect={connectWallet}
            getProvider={getWalletProvider}
          />
        )}
        {page === "markets" && (
          <>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> TRAX · INDEPENDENT LAUNCHPAD ON ELYSIUM</div>
            <h1>Launch on Elysium.<br /><span>Pair with what matters.</span></h1>
            <p className="hero-description">
              Create a token on Montra and pair it with HYPE, BLOB, MONTRA, tokenized stocks,
              crypto, composites or 54 quote assets in total. Live terms from the Montra book, a full simulation before you
              sign, and control at every stage.
            </p>
            <div className="quote-chips" aria-label="Supported quote assets">
              <span>HYPE</span><span>KNTQ</span><span className="hot">BLOB</span>
              <span>MONTRA</span><span>USDC</span><span>UBTC</span>
              <span>wNVDAx</span><span>EQTSLA</span><span>EQAAPL</span><span>EQMSFT</span>
              <span>ELON</span><span className="hot">54 quote assets</span>
            </div>
            <div className="hero-actions">
              <button className="primary-button" onClick={openLaunch}>
                Start a launch <ArrowUpRight size={17} />
              </button>
              <a className="text-link" href="https://montramarkets.xyz/docs" target="_blank" rel="noreferrer">
                Explore Montra docs <ExternalLink size={14} />
              </a>
            </div>
            <div className="hero-note"><ShieldCheck size={15} /> Simulate first · Nothing is sent until you approve in your wallet</div>
          </div>
          <div className="hero-visual">
            <div className="visual-orbit orbit-one" />
            <div className="visual-orbit orbit-two" />
            <div className="visual-core">
              <img className="core-logo" src="/trax-logo.png" alt="TRAX" />
              <span className="core-caption">TRAX / 001</span>
            </div>
            <div className="float-card card-top">
              <span className="mini-label">NETWORK</span>
              <strong>Elysium</strong>
              <span className="mini-status"><i /> Chain ID 99901 · Gas HYPE</span>
            </div>
            <div className="float-card card-bottom">
              <span className="mini-label">LAUNCH FLOW</span>
              <strong>launchWith, live terms</strong>
              <span className="mini-status">Quote · Fee tier · Anti-snipe</span>
            </div>
          </div>
        </section>

        <PlatformStats />

        <ExploreTokens onSwap={setSwapTarget} />

        <section className="section how-section" id="how-it-works">
          <div className="section-heading">
            <div><div className="eyebrow">A CLEARER WAY TO LAUNCH</div><h2>From idea to launch.</h2></div>
            <p>Every term is read live from Montra and simulated on-chain before a wallet transaction is ever requested.</p>
          </div>
          <div className="steps-grid">
            <article className="step-card">
              <span className="step-number">01</span><div className="step-icon"><Sparkles size={20} /></div>
              <h3>Define your token</h3><p>Add the name, symbol, image and project details.</p>
            </article>
            <article className="step-card">
              <span className="step-number">02</span><div className="step-icon"><ShieldCheck size={20} /></div>
              <h3>Choose your pair &amp; terms</h3><p>Pick the quote asset, fee tier and anti-snipe window from live Montra offers.</p>
            </article>
            <article className="step-card">
              <span className="step-number">03</span><div className="step-icon"><ArrowUpRight size={20} /></div>
              <h3>Simulate, then launch</h3><p>Run a read-only preflight simulation, then approve the launch in your wallet.</p>
            </article>
          </div>
        </section>

        <section className="about-section" id="about">
          <div className="about-mark"><img className="about-logo" src="/trax-logo.png" alt="TRAX" /></div>
          <div><div className="eyebrow">BUILT FOR ELYSIUM</div><h2>Independent interface.<br />Montra-native launch flow.</h2><p>TRAX is an independent builder project, powered by Montra. It is not an official Montra product or endorsement.</p></div>
          <a href="https://montramarkets.xyz/docs/build" target="_blank" rel="noreferrer" className="round-link" aria-label="Read Montra builder docs"><ArrowUpRight size={20} /></a>
        </section>
          </>
        )}
        {page === "create" && (
          <>
        <section className="create-section" id="create-token">
          <div className="create-intro">
            <div className="eyebrow">TOKEN STUDIO</div>
            <h2>Make it yours.</h2>
            <p>Start with the identity of your project, then set the pair and terms. One click simulates the launch, then your wallet asks you to confirm.</p>
            <div className="safe-callout"><ShieldCheck size={18} /><span><b>Simulate before you sign</b><br />Preflight runs the exact launch on-chain read-only. No transaction is sent until you approve it in your wallet.</span></div>
          </div>
          <div className="studio-card">
            <div className="studio-header">
              <div><span className="studio-kicker">NEW PROJECT</span><h3>Create token</h3></div>
              <span className="draft-badge">LIVE TERMS</span>
            </div>
            <div className="studio-content">
                <div className="field-row">
                  <label>Token name<input value={form.name} maxLength={32} onChange={(e) => update("name", e.target.value)} placeholder="e.g. Montra Labs" /></label>
                  <label>Symbol<input value={form.symbol} onChange={(e) => update("symbol", Array.from(e.target.value.replace(/[^0-9\p{L}\p{M}#/=\p{Emoji_Presentation}]/ug, "")).slice(0, 10).join(""))} placeholder="e.g. MLAB" /></label>
                </div>
                <label>Project description<textarea value={form.description} maxLength={240} onChange={(e) => update("description", e.target.value)} placeholder="What is your project about?" rows={3} /></label>
                <label>Logo <span className="optional">PNG, JPG, WebP or GIF · uploads automatically</span>
                  <input className="file-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => { void handleLogoSelect(e.target.files?.[0] ?? null); }} />
                </label>
                {logoFile && (
                  <div className="logo-status">
                    {logoPreview && <img className="logo-thumb" src={logoPreview} alt="Token logo" />}
                    <span className="file-name">{logoName}</span>
                    {isUploading && <span className="upload-note">Uploading…</span>}
                    {!isUploading && uploadState === "ready" && imageUri && (
                      <span className="upload-note ready"><Check size={13} /> {metadataReady ? "Logo & metadata ready" : "Logo ready"}</span>
                    )}
                    {uploadState === "error" && (
                      <span className="upload-note error">{uploadError} <button className="retry-button" type="button" onClick={retryUpload}>Retry</button></span>
                    )}
                  </div>
                )}
                <div className="field-row">
                  <label>Website <span className="optional">Optional</span><input value={form.website} onChange={(e) => update("website", e.target.value)} placeholder="https://" /></label>
                  <label>X / Twitter <span className="optional">Optional</span><input value={form.twitter} onChange={(e) => update("twitter", e.target.value)} placeholder="@project" /></label>
                </div>
                <LaunchConfigPanel onSelectionChange={handleLaunchConfigSelection} />
                <label>First Buy <span className="optional">Optional · paid in {launchConfig?.quote ?? "HYPE"}</span>
                  <span className="input-with-suffix">
                    <input type="number" min="0" step="any" value={firstBuyInput} onChange={(e) => { setFirstBuyInput(e.target.value); setPreparedLaunch(null); setApprovalStatus(""); setPreflightStatus(""); setTransactionHash(""); setLaunchedToken(""); setLaunchStatus(""); setLaunchPhase("idle"); }} placeholder="0" />
                    <span className="input-suffix">{launchConfig?.quote ?? "HYPE"}</span>
                  </span>
                  <span className="optional">Your initial buy at launch, in the selected quote asset. Minimum token output: 0.</span>
                </label>
                {launchConfig && (
                  <div className="launch-summary" aria-label="Launch summary">
                    <span className="summary-chip">Pair <b>{launchConfig.quote}</b></span>
                    <span className="summary-chip">Fee <b>{launchConfig.fee}</b></span>
                    <span className="summary-chip">Anti-snipe <b>{launchConfig.windowLabel}</b></span>
                    <span className="summary-chip">First buy <b>{firstBuyInput.trim() || "0"} {launchConfig.quote}</b></span>
                    {isTraxNamed(form.name, form.symbol) && !isOfficialTraxDeployer(walletAddress) ? (
                      <span className="summary-chip"><NotOfficialBadge compact /> badge will be shown for this token</span>
                    ) : null}
                  </div>
                )}
                {(launchStatus || approvalStatus || preflightStatus || launchedToken) && (
                  <div className={"launch-status" + (launchPhase === "error" ? " error" : launchPhase === "done" ? " success" : "")}>
                    {launchedToken ? (
                      <span>✓ Launched: {launchedToken} · <a href={`#token/${launchedToken}`}>View on TRAX market</a></span>
                    ) : (
                      <span>{launchStatus || approvalStatus || preflightStatus}</span>
                    )}
                  </div>
                )}
                <div className="form-actions">
                  <button className="primary-button" type="button" disabled={!canPreview || !launchConfig || launchBusy || launchPhase === "done"} onClick={handleDirectLaunch}>{launchButtonLabel} <ArrowRight size={16} /></button>
                </div>
            </div>
          </div>
        </section>


        <section className="preview-section" id="token-preview">
          <div className="section-heading compact-heading">
            <div><div className="eyebrow">LOCAL PREVIEW</div><h2>Project overview.</h2></div>
            <span className="preview-label">LIVE PREVIEW</span>
          </div>
          <div className="preview-card">
            <div className="token-avatar">{logoPreview ? <img src={logoPreview} alt="Token logo preview" /> : form.symbol ? Array.from(form.symbol)[0] : "?"}</div>
            <div className="preview-main">
              <div className="preview-title">{form.name || "Your token name"} <span>{form.symbol ? `$${form.symbol}` : "$SYMBOL"}</span>{isTraxNamed(form.name, form.symbol) && !isOfficialTraxDeployer(walletAddress) ? <NotOfficialBadge /> : null}</div>
              <p>{form.description || "Your project description will appear here once you add it in Token Studio."}</p>
              <div className="preview-meta"><span>Network · Elysium</span><span>Pair · {launchConfig?.quote ?? "—"}</span><span>Supply · {launchConfig?.supply ?? "—"}</span><span>Fee · {launchConfig?.fee ?? "—"}</span></div>
            </div>
            <div className="preview-state"><span className="preview-dot" /> Draft</div>
          </div>
        </section>

          </>
        )}
        {page === "your-launches" && (
        <YourLaunches
          walletAddress={walletAddress}
          onMigrateLaunch={(token, creator) => {
            setLocalLaunches((prev) => {
              const next = prev.map((l) => (l.token.toLowerCase() === token.toLowerCase() ? { ...l, creator } : l));
              try { window.localStorage.setItem("montra-strategy.launches.v1", JSON.stringify(next)); } catch { /* storage unavailable */ }
              return next;
            });
          }}
          localLaunches={localLaunches}
          refreshKey={transactionHash}
          onConnect={connectWallet}
          onSwap={setSwapTarget}
        />
        )}
        {page === "swap" && (
        <SwapPanel walletAddress={walletAddress} onConnect={connectWallet} getProvider={getWalletProvider} />
        )}
        {page === "claim-fees" && (
        <ClaimFeesPanel walletAddress={walletAddress} onConnect={connectWallet} getProvider={getWalletProvider} onSwap={setSwapTarget} />
        )}
      </main>

      <footer className="footer">
        <div className="footer-brand">
          <a className="brand" href="#markets" aria-label="TRAX markets"><img className="brand-logo" src="/trax-logo.png" alt="TRAX" /><span className="brand-word" aria-label="TRAX">TRΛX</span></a>
          <p>TRAX — independent builder project on Elysium, powered by Montra. Not an official Montra product. Always simulate before you sign.</p>
        </div>
        <nav className="footer-links" aria-label="Footer">
          <a href="#create">Create token</a>
          <a href="#markets">Markets</a>
          <a href="#your-launches">Your launches</a>
          <a href="#swap">Swap</a>
          <a href="#claim-fees">Claim fees</a>
          <a href="#docs">Docs</a>
          <a href="#how-it-works">How it works</a>
        </nav>
        <div className="footer-links">
          <a href="https://x.com/Traxkrdotfun" target="_blank" rel="noreferrer">𝕏 @Traxkrdotfun <ExternalLink size={13} /></a>
          <a href="https://montramarkets.xyz/docs" target="_blank" rel="noreferrer">Montra documentation <ExternalLink size={13} /></a>
          <a href="https://montramarkets.xyz/docs/build" target="_blank" rel="noreferrer">Builder docs <ExternalLink size={13} /></a>
          <span className="network-pill"><i /> Elysium · Chain ID 99901</span>
        </div>
      </footer>

      {swapTarget && (
        <div
          className="swap-modal-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`Swap ${swapTarget.symbol}`}
          onClick={() => setSwapTarget(null)}
        >
          <div className="swap-modal" onClick={(e) => e.stopPropagation()}>
            <div className="swap-modal-head">
              <div>
                <div className="eyebrow">SWAP ON MONTRA POOLS</div>
                <h3>{swapTarget.name || swapTarget.symbol} <span>${swapTarget.symbol}</span>{swapTarget.notOfficial ? <NotOfficialBadge /> : null}</h3>
              </div>
              <button className="swap-modal-close" onClick={() => setSwapTarget(null)} aria-label="Close swap">
                <X size={18} />
              </button>
            </div>
            <SwapPanel
              key={swapTarget.address.toLowerCase()}
              walletAddress={walletAddress}
              onConnect={connectWallet}
              getProvider={getWalletProvider}
              initialTarget={swapTarget}
              embedded
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;