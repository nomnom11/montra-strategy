import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LaunchConfigPanel, { type LaunchConfigSummary } from "./LaunchConfigPanel";
import YourLaunches, { type LocalLaunch } from "./YourLaunches";
import ExploreTokens from "./ExploreTokens";
import { uploadLogoImage, uploadMetadataJson } from "./metadata";
import { createWalletClient, custom, defineChain, formatEther, type Address, type Hex } from "viem";
import { runLaunchPreflight, type LaunchChoice, type LaunchParams } from "./LaunchPreflight";
import { approveQuoteToken, executeLaunch, parseQuoteAmount } from "./LaunchExecution";

type Eip1193Provider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
  providers?: Eip1193Provider[];
  isOkxWallet?: boolean;
  isOKXWallet?: boolean;
};

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
    okxwallet?: Eip1193Provider;
  }
}

function getWalletProvider(): Eip1193Provider | undefined {
  if (window.okxwallet) return window.okxwallet;
  const providers = window.ethereum?.providers;
  const okxProvider = providers?.find(
    (provider) => provider.isOkxWallet || provider.isOKXWallet
  );
  return okxProvider ?? window.ethereum;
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

function App() {
  const [form, setForm] = useState<TokenForm>(initialForm);
  const [showForm, setShowForm] = useState(false);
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
  const [walletAddress, setWalletAddress] = useState("");
  const [walletStatus, setWalletStatus] = useState("Not connected");
  const [launchConfig, setLaunchConfig] = useState<LaunchConfigSummary | null>(null);
  const [firstBuyInput, setFirstBuyInput] = useState("0");
  const [showReview, setShowReview] = useState(false);
  const [isPreflightRunning, setIsPreflightRunning] = useState(false);
  const [isApproving, setIsApproving] = useState(false);
  const [approvalStatus, setApprovalStatus] = useState("");
  const [preflightStatus, setPreflightStatus] = useState("");
  const [predictedToken, setPredictedToken] = useState("");
  const [estimatedGas, setEstimatedGas] = useState("");
  const [estimatedGasCost, setEstimatedGasCost] = useState("");
  const [preparedLaunch, setPreparedLaunch] = useState<{ params: LaunchParams; factoryAddress: Address; expectedConfig: { baseSupply: bigint; totalFeePips: bigint; quoteAddress: Address }; choice: LaunchChoice } | null>(null);
  const [isLaunching, setIsLaunching] = useState(false);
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
    setPredictedToken("");
    setPreparedLaunch(null);
    setApprovalStatus("");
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
    setPredictedToken("");
    setPreparedLaunch(null);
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

  const handleApproveQuote = async () => {
    if (!walletAddress || !launchConfig) {
      setApprovalStatus("Connect your wallet and pick a configuration first.");
      return;
    }
    if (launchConfig.quoteAddress.toLowerCase() === "0x0000000000000000000000000000000000000000") {
      setApprovalStatus("The HYPE configuration does not need an ERC20 approval.");
      return;
    }
    const firstBuyValue = firstBuyInput.trim() || "0";
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(firstBuyValue) || (firstBuyValue.includes(".") && firstBuyValue.split(".")[1].length > 18)) {
      setApprovalStatus("First Buy must be a non-negative number with at most 18 decimals.");
      return;
    }
    const amount = await parseQuoteAmount(firstBuyValue, launchConfig.quoteAddress as Address);
    if (amount <= 0n) {
      setApprovalStatus(`Enter a First Buy greater than 0 ${launchConfig.quote} to run the approval.`);
      return;
    }
    const provider = getWalletProvider();
    if (!provider) {
      setApprovalStatus("Wallet not found.");
      return;
    }
    try {
      setIsApproving(true);
      setApprovalStatus(`Checking balance and allowance for ${launchConfig.quote}...`);
      const expectedConfig = {
        baseSupply: launchConfig.baseSupply,
        totalFeePips: launchConfig.totalFeePips,
        quoteAddress: launchConfig.quoteAddress as Address
      };
      const result = await approveQuoteToken(
        provider,
        walletAddress as Address,
        amount,
        expectedConfig
      );
      setPreparedLaunch(null);
      setPreflightStatus("");
      setApprovalStatus(result.alreadyApproved
        ? `${launchConfig.quote} allowance is sufficient. You can run Preflight now.`
        : `${launchConfig.quote} approval succeeded. Run Preflight again. Transaction: ` + result.transactionHash);
    } catch (error) {
      console.error("[APPROVAL ERROR]", error);
      setApprovalStatus(error instanceof Error ? error.message : "Approval failed.");
    } finally {
      setIsApproving(false);
    }
  };

  const handlePreflight = async () => {
    console.log("[PREFLIGHT] Button clicked");
    setPreflightStatus("Preflight started...");
    if (!walletAddress || !launchConfig || !metadataUri || !imageUri) {
      setPreflightStatus("Complete the token details, configuration, and wallet connection first.");
      return;
    }

    const provider = getWalletProvider();
    if (!provider) {
      setPreflightStatus("Wallet not found.");
      return;
    }

    try {
      setIsPreflightRunning(true);
      setPreflightStatus("Checking the network and Factory configuration...");
      setPredictedToken("");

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
        // Platform split: 10% of creator fees to the montra-strategy
        // platform wallet, 90% stays with the launching creator.
        feeRecipients: [walletAddress as Address, "0x49c8a3823c5b0ef47b589c0ded492e55dd474de7" as Address],
        feeShares: [9000, 1000],
        firstBuyAmount,
        firstBuyMinOut: 0n,
        permit: {
          deadline: 0n,
          v: 0,
          r: zeroHash,
          s: zeroHash
        }
      };

      setPreflightStatus("Running the contract simulation...");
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
      setPreparedLaunch({
        params,
        factoryAddress: result.factoryAddress,
        expectedConfig,
        choice: result.choice
      });
      setTransactionHash("");
      setLaunchedToken("");

      setPredictedToken(String(result.predictedToken));
      setEstimatedGas(result.estimatedGas.toString());
      setEstimatedGasCost(formatEther(result.estimatedGasCost));
      setPreflightStatus("Simulation succeeded. No transaction was sent.");
    } catch (error) {
      console.error("[PREFLIGHT ERROR]", error);
      setPreflightStatus(error instanceof Error ? error.message : "Preflight failed.");
      setPredictedToken("");
      setEstimatedGas("");
      setEstimatedGasCost("");
      setPreparedLaunch(null);
    } finally {
      setIsPreflightRunning(false);
    }
  };

  const handleLaunch = async () => {
    if (!preparedLaunch || !walletAddress) {
      setLaunchStatus("Run Preflight and connect your wallet first.");
      return;
    }
    const provider = getWalletProvider();
    if (!provider) {
      setLaunchStatus("Wallet not found.");
      return;
    }
    try {
      setIsLaunching(true);
      setLaunchStatus("Re-checking the Factory and simulation...");
      const result = await executeLaunch(
        provider,
        walletAddress as Address,
        preparedLaunch.params,
        preparedLaunch.factoryAddress,
        preparedLaunch.expectedConfig,
        preparedLaunch.choice
      );
      setTransactionHash(result.transactionHash);
      setLaunchedToken(result.token);
      const record: LocalLaunch = {
        token: result.token,
        tx: result.transactionHash,
        name: preparedLaunch.params.name,
        symbol: preparedLaunch.params.symbol,
        quote: launchConfig?.quote ?? "HYPE",
        at: Date.now()
      };
      setLocalLaunches((prev) => {
        const next = [record, ...prev.filter((l) => l.token.toLowerCase() !== record.token.toLowerCase())].slice(0, 50);
        try { window.localStorage.setItem("montra-strategy.launches.v1", JSON.stringify(next)); } catch { /* storage unavailable */ }
        return next;
      });
      setLaunchStatus("Token launched successfully and the contract event was verified.");
    } catch (error) {
      console.error("[LAUNCH ERROR]", error);
      setLaunchStatus(error instanceof Error ? error.message : "Launch failed.");
    } finally {
      setIsLaunching(false);
    }
  };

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
      setWalletStatus(chainId === 99901 ? "Connected · Elysium" : "Wrong network · Chain ID " + chainId);
    } catch (error) {
      setWalletStatus(error instanceof Error ? error.message : "Wallet connection cancelled");
    }
  };

  const openLaunch = () => {
    setShowForm(true);
    window.setTimeout(() => {
      document.getElementById("create-token")?.scrollIntoView({ behavior: "smooth" });
    }, 50);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="Montra Strategy home">
          <img src="https://i.imgur.com/4SS7yl4.png" alt="Montra Strategy" style={{ width: 36, height: 36, objectFit: "contain" }} />
          <span>MONTRA <b>STRATEGY</b></span>
        </a>
        <nav className={mobileMenu ? "nav-links open" : "nav-links"}>
          <a href="#explore">Explore</a>
          <a href="#how-it-works">How it works</a>
          <a href="#create-token" onClick={() => setShowForm(true)}>Create token</a>
          <a href="#your-launches">Your launches</a>
          <a href="#about">About</a>
        </nav>
        <div className="nav-actions">
          <span className="network-pill"><i /> Elysium</span>
          <button className="wallet-button" onClick={connectWallet} title={walletStatus}>
            <Wallet size={16} /> {walletAddress ? walletAddress.slice(0, 6) + "..." + walletAddress.slice(-4) : "Connect wallet"}
          </button>
          <span className={walletStatus.startsWith("Connected") ? "wallet-status ok" : "wallet-status"} title={walletStatus}>{walletStatus}</span>
          <button className="mobile-menu" onClick={() => setMobileMenu(!mobileMenu)} aria-label="Toggle menu">
            {mobileMenu ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>
      </header>

      <main>
        <section className="hero">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-dot" /> INDEPENDENT LAUNCHPAD ON ELYSIUM</div>
            <h1>Launch on Elysium.<br /><span>Pair with what matters.</span></h1>
            <p className="hero-description">
              Create a token on Montra and pair it with HYPE, KNTQ, BLOB or tokenized
              stocks. Live terms from the Montra book, a full simulation before you
              sign, and control at every stage.
            </p>
            <div className="quote-chips" aria-label="Supported quote assets">
              <span>HYPE</span><span>KNTQ</span><span className="hot">BLOB</span>
              <span>wNVDAx</span><span>xyz:NVDA3L</span><span>EQTSLA</span><span>EQSPCX</span>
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
              <img className="core-logo" src="https://i.imgur.com/4SS7yl4.png" alt="Montra Strategy" />
              <span className="core-caption">STRATEGY / 001</span>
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

        <section className="stats-strip" aria-label="Platform details">
          <div><span className="stat-label">NETWORK</span><strong>Elysium</strong></div>
          <div><span className="stat-label">CHAIN ID</span><strong>99901</strong></div>
          <div><span className="stat-label">QUOTE ASSETS</span><strong>7 pairs</strong></div>
          <div><span className="stat-label">FEE TIERS</span><strong className="status-text">1% – 10%</strong></div>
        </section>

        <ExploreTokens />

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

        <section className="create-section" id="create-token">
          <div className="create-intro">
            <div className="eyebrow">TOKEN STUDIO</div>
            <h2>Make it yours.</h2>
            <p>Start with the identity of your project, then set the pair and terms. You review and simulate everything before signing.</p>
            <div className="safe-callout"><ShieldCheck size={18} /><span><b>Simulate before you sign</b><br />Preflight runs the exact launch on-chain read-only. No transaction is sent until you approve it in your wallet.</span></div>
          </div>
          <div className="studio-card">
            <div className="studio-header">
              <div><span className="studio-kicker">NEW PROJECT</span><h3>Create token</h3></div>
              <span className="draft-badge">LIVE TERMS</span>
            </div>
            {!showForm ? (
              <div className="empty-studio">
                <div className="empty-icon"><Sparkles size={22} /></div>
                <h3>Your next launch starts here.</h3>
                <p>Enter your token details, choose a quote pair like BLOB or HYPE, and simulate the launch before signing.</p>
                <button className="primary-button" onClick={() => setShowForm(true)}>Create token <ArrowRight size={16} /></button>
              </div>
            ) : (
              <div className="studio-content">
                <LaunchConfigPanel onSelectionChange={handleLaunchConfigSelection} />
                <label>First Buy <span className="optional">Optional · {launchConfig?.quote ?? "HYPE"}</span><input type="number" min="0" step="any" value={firstBuyInput} onChange={(e) => { setFirstBuyInput(e.target.value); setPreparedLaunch(null); setApprovalStatus(""); setPreflightStatus(""); setPredictedToken(""); setEstimatedGas(""); setEstimatedGasCost(""); setTransactionHash(""); setLaunchedToken(""); setLaunchStatus(""); }} placeholder="0" /><span className="optional">Initial buy uses the selected quote asset. Minimum token output: 0.</span></label>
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
                <div className="form-actions">
                  <button className="secondary-button" onClick={() => { uploadSeq.current++; setForm(initialForm); setLogoName(""); setLogoPreview(""); setLogoFile(null); setImageUri(""); setMetadataUri(""); setUploadedKey(""); setUploadState("idle"); setUploadError(""); setShowReview(false); const fileInput=document.querySelector<HTMLInputElement>(".file-input"); if(fileInput) fileInput.value=""; }}>Clear form</button>
                  <button className="primary-button" disabled={!canPreview || !launchConfig} onClick={() => { setShowReview(true); window.setTimeout(() => document.getElementById("launch-review")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }}>{isUploading ? "Uploading logo…" : "Review launch"} <ArrowRight size={16} /></button>
                </div>
              </div>
            )}
          </div>
        </section>


        {showReview && (
          <section className="review-section" id="launch-review">
            <div className="review-heading">
              <div>
                <div className="eyebrow">FINAL CHECK</div>
                <h2>Launch review.</h2>
                <p>Verify your token identity and Factory configuration before proceeding.</p>
              </div>
              <span className="review-status"><i /> READY FOR REVIEW</span>
            </div>

            <div className="review-grid">
              <article className="review-card">
                <div className="review-card-heading">
                  <span className="review-icon"><Sparkles size={17} /></span>
                  <div><small>01 · TOKEN IDENTITY</small><h3>Project overview</h3></div>
                </div>
                <div className="review-token">
                  <div className="review-avatar">
                    {logoPreview ? <img src={logoPreview} alt="Token logo" /> : Array.from(form.symbol || "?")[0]}
                  </div>
                  <div><strong>{form.name || "Unnamed token"}</strong><span>${form.symbol || "SYMBOL"}</span></div>
                </div>
                <p className="review-description">{form.description || "No project description provided."}</p>
                <div className="review-divider" />
                <div className="review-line"><span>Website</span><b>{form.website || "Not provided"}</b></div>
                <div className="review-line"><span>X / Twitter</span><b>{form.twitter || "Not provided"}</b></div>
                <div className="review-line"><span>Logo &amp; metadata</span><b>{metadataReady ? "✓ Ready" : "Not ready"}</b></div>
              </article>

              <article className="review-card">
                <div className="review-card-heading">
                  <span className="review-icon"><ShieldCheck size={17} /></span>
                  <div><small>02 · FACTORY PARAMETERS</small><h3>Launch configuration</h3></div>
                </div>
                <div className="review-line"><span>Fee tier</span><b>{launchConfig?.fee ?? "—"}</b></div>
                <div className="review-line"><span>Anti-snipe window</span><b>{launchConfig?.windowLabel ?? "—"}</b></div>
                <div className="review-line"><span>Base supply</span><b>{launchConfig?.supply ?? "—"}</b></div>
                <div className="review-line"><span>Quote asset</span><b>{launchConfig?.quote ?? "—"}</b></div>
                <div className="review-line"><span>First Buy</span><b>{firstBuyInput.trim() || "0"} {launchConfig?.quote ?? "HYPE"}</b></div>
                <div className="review-divider" />
                <div className="review-line"><span>Network</span><b>Elysium</b></div>
                <div className="review-line"><span>Chain ID</span><b>99901</b></div>
                <div className="review-line"><span>Factory</span><b className="review-address">0x38D3...fcD15</b></div>
              </article>
            </div>

            <div className="review-safety">
              <ShieldCheck size={20} />
              <div><strong>Launch review · Transaction requires wallet approval</strong><p>No transaction is sent until you complete Preflight and explicitly approve the Launch transaction in your wallet.</p></div>
            </div>

            <div className="review-safety">
              <div>
                <strong>Preflight requirements</strong>
                <p>Wallet: {walletAddress ? "Connected" : "Not connected"} · Configuration: {launchConfig ? "Selected" : "Not selected"} · Logo &amp; metadata: {metadataReady ? "Ready" : "Not ready"}</p>
              </div>
            </div>

            <div className="review-safety">
              <ShieldCheck size={20} />
              <div>
                <strong>Token approval</strong>
                <p>{approvalStatus || "For a First Buy, approve the selected quote asset. HYPE does not need an ERC20 approval."}</p>
                <strong>Preflight simulation</strong>
                <p>{preflightStatus || "Run the read-only check before considering deployment."}</p>
                {predictedToken && <p className="review-address">Predicted token: {predictedToken}</p>}
                {estimatedGas && <p>Estimated gas: {Number(estimatedGas).toLocaleString("en-US")}</p>}
                {estimatedGasCost && <p>Estimated gas cost: {estimatedGasCost} HYPE</p>}
                {launchStatus && <p>{launchStatus}</p>}
                {transactionHash && <p className="review-address">Transaction: {transactionHash}</p>}
                {launchedToken && <p className="review-address">Launched token: {launchedToken}</p>}
              </div>
            </div>

            <div className="review-actions">
              {launchConfig && launchConfig.quoteAddress.toLowerCase() !== "0x0000000000000000000000000000000000000000" && (
                <button
                  className="secondary-button"
                  type="button"
                  onClick={handleApproveQuote}
                  disabled={isApproving || !walletAddress || !launchConfig || Number(firstBuyInput) <= 0}
                >
                  {isApproving ? "Approving..." : "Approve " + launchConfig.quote}
                </button>
              )}
              <button
                className="secondary-button"
                type="button"
                onClick={handlePreflight}
                disabled={isPreflightRunning || !walletAddress || !launchConfig || !metadataUri || !imageUri}
              >
                {isPreflightRunning ? "Simulating..." : "Run Preflight Simulation"}
              </button>
              <button className="secondary-button" onClick={() => { setShowReview(false); document.getElementById("create-token")?.scrollIntoView({ behavior: "smooth" }); }}> <ArrowRight size={15} style={{ transform: "rotate(180deg)" }} /> Back to configuration</button>
              <button className="primary-button" type="button" onClick={handleLaunch} disabled={!preparedLaunch || isLaunching || Boolean(transactionHash)}>{isLaunching ? "Launching..." : transactionHash ? "Launch successful" : "Launch token"} <ArrowUpRight size={15} /></button>
            </div>
          </section>
        )}
        <section className="preview-section" id="token-preview">
          <div className="section-heading compact-heading">
            <div><div className="eyebrow">LOCAL PREVIEW</div><h2>Project overview.</h2></div>
            <span className="preview-label">LIVE PREVIEW</span>
          </div>
          <div className="preview-card">
            <div className="token-avatar">{logoPreview ? <img src={logoPreview} alt="Token logo preview" /> : form.symbol ? Array.from(form.symbol)[0] : "?"}</div>
            <div className="preview-main">
              <div className="preview-title">{form.name || "Your token name"} <span>{form.symbol ? `$${form.symbol}` : "$SYMBOL"}</span></div>
              <p>{form.description || "Your project description will appear here once you add it in Token Studio."}</p>
              <div className="preview-meta"><span>Network · Elysium</span><span>Pair · {launchConfig?.quote ?? "—"}</span><span>Supply · {launchConfig?.supply ?? "—"}</span><span>Fee · {launchConfig?.fee ?? "—"}</span></div>
            </div>
            <div className="preview-state"><span className="preview-dot" /> Draft</div>
          </div>
        </section>

        <YourLaunches
          walletAddress={walletAddress}
          localLaunches={localLaunches}
          refreshKey={transactionHash}
          onConnect={connectWallet}
        />

        <section className="about-section" id="about">
          <div className="about-mark"><img className="about-logo" src="https://i.imgur.com/4SS7yl4.png" alt="Montra Strategy" /></div>
          <div><div className="eyebrow">BUILT FOR ELYSIUM</div><h2>Independent interface.<br />Montra-native launch flow.</h2><p>Montra Strategy is an independent builder project. It is not an official Montra product or endorsement.</p></div>
          <a href="https://montramarkets.xyz/docs/build" target="_blank" rel="noreferrer" className="round-link" aria-label="Read Montra builder docs"><ArrowUpRight size={20} /></a>
        </section>
      </main>

      <footer className="footer">
        <a className="brand" href="#"><img src="https://i.imgur.com/4SS7yl4.png" alt="Montra Strategy" style={{ width: 36, height: 36, objectFit: "contain" }} /><span>MONTRA <b>STRATEGY</b></span></a>
        <span>Independent builder project · Built on Elysium</span>
        <a href="https://montramarkets.xyz/docs" target="_blank" rel="noreferrer">Montra documentation <ExternalLink size={13} /></a>
      </footer>
    </div>
  );
}

export default App;