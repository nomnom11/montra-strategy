import { ArrowLeft } from "lucide-react";

// Docs (#docs) — accurate to what TRAX actually does today.
const SECTIONS = [
  { id: "overview", label: "Overview" },
  { id: "launch", label: "Launch a token" },
  { id: "quotes", label: "Quote assets" },
  { id: "fees", label: "Creator fees & split" },
  { id: "swap", label: "Swap" },
  { id: "token-page", label: "Token page" },
  { id: "your-launches", label: "Your launches" },
  { id: "faq", label: "FAQ" },
  { id: "contracts", label: "Contracts" }
] as const;

export default function DocsPage() {
  return (
    <section className="docs-section">
      <a className="detail-back" href="#markets"><ArrowLeft size={15} /> Back to Markets</a>
      <div className="eyebrow">DOCUMENTATION</div>
      <h2 className="docs-title">TRAX docs.</h2>
      <div className="docs-layout">
        <nav className="docs-nav" aria-label="Docs sections">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#docs-${s.id}`}>{s.label}</a>
          ))}
        </nav>
        <article className="docs-body">
          <h3 id="docs-overview">Overview</h3>
          <p>
            TRAX is an independent launchpad interface on the Elysium network
            (Chain ID 99901, gas in HYPE). Tokens launched here are created through Montra's
            factory and trade in Montra pools — the same pools the Montra app trades. It is
            not an official Montra product. The site is non-custodial: your wallet signs every
            transaction, and nothing is sent until you approve in your wallet.
          </p>

          <h3 id="docs-launch">Launch a token</h3>
          <ol>
            <li><b>Connect your wallet</b> on the Elysium network. You need a little HYPE for gas.</li>
            <li><b>Name, symbol, description</b> — and pick a logo file. The logo and metadata
              upload automatically as soon as you choose the file; there is no separate upload step.</li>
            <li><b>Choose your pair &amp; terms:</b> one of 54 quote assets, a fee tier
              (1% / 2% / 3% / 5% / 10%), and an anti-snipe window. Terms are read live from the
              Montra book.</li>
            <li><b>Optional first buy</b> in your quote asset, so you hold supply from the first block.</li>
            <li><b>Click Launch token.</b> A full simulation runs silently first — if it would
              revert, you see the error and your wallet is never prompted. If a quote approval is
              needed, it is requested automatically, then the launch itself. One click, wallet
              confirmations only.</li>
          </ol>
          <p>
            After launching, your token appears under Your launches. It may show an INDEXING badge
            until Montra indexes it, then flips to LIVE with its logo, market cap and holders.
          </p>

          <h3 id="docs-quotes">Quote assets</h3>
          <p>
            Every token trades against a <b>quote asset</b> — its pair. There are 54 quote assets:
            crypto &amp; Elysium assets (HYPE, KNTQ, kHYPE, UBTC, UETH, USOL…), tokenized stocks
            (EQTSLA, EQNVDA, EQAAPL, wSPYx…), composites (ELON, BEDROCK, COMPUTE, MEGACAP…),
            assets launched on Montra (MONTRA, BLOB, LiquidV…), and the USDC stablecoin.
          </p>
          <p>
            The pair matters: price, market cap and creator fees are all denominated in the quote
            asset, and the token can only be swapped directly against that quote. Pick a quote
            with real liquidity and an audience that already holds it.
          </p>

          <h3 id="docs-fees">Creator fees &amp; platform split</h3>
          <p>
            Your chosen fee tier is charged on trades in your pool. Creator fees from tokens
            launched through TRAX are split automatically: <b>99% to you, the creator,
            and 1% to the platform</b> (wallet <code>0x49c8a3823c5b0ef47b589c0ded492e55dd474de7</code>).
            This is disclosed on the launch form before you launch. Tokens launched
            before this change keep the split they launched with.
          </p>
          <p>
            To collect, open <a href="#claim-fees">Claim fees</a> with the same wallet. It lists
            every token where your wallet earns fees and the claimable amount in each quote
            currency. One click simulates, then prompts your wallet. Split-fee tokens pay out
            through their splitter contract, which distributes to all recipients at once.
            Fees are paid in the token's quote currency — a BLOB-paired token pays fees in BLOB,
            a HYPE-paired token in HYPE.
          </p>

          <h3 id="docs-swap">Swap</h3>
          <p>
            Swap directly on any token card (the Swap button), on the token page (Buy / Sell
            tabs), or on the <a href="#swap">Swap page</a> with search and paste-a-contract-address.
            Quotes come live from the Montra router, with price impact, minimum received and
            slippage tolerance (0.5% / 1% / 3% / custom) shown before you confirm. Simulation runs
            before your wallet is prompted; approvals are requested automatically when needed.
          </p>
          <p>
            Routing is <b>direct pool only</b>: a token swaps against its own quote asset
            (for example BLOB ↔ KNTQ). There is no multi-hop routing (such as HYPE → KNTQ → BLOB)
            on this site yet. Thin pools can revert on sell when there is no liquidity in that
            direction — the swap then simply doesn't execute and nothing is sent.
          </p>

          <h3 id="docs-token-page">Token page</h3>
          <p>
            Click any token card to open its page: price, 24h change, market cap, volume,
            holders, supply and burned, fee tier, and fees paid — plus a market-cap candlestick
            chart (1m / 5m / 15m / 1h / 4h / 1d) with volume, and the Buy / Sell panel. Token
            pages are shareable links.
          </p>

          <h3 id="docs-your-launches">Your launches &amp; wallet</h3>
          <p>
            <a href="#your-launches">Your launches</a> shows only the tokens of the connected
            wallet; switching accounts updates the list immediately. Your wallet stays connected
            across page refreshes until you click Disconnect. New launches show INDEXING until
            Montra indexes them, usually shortly after launch.
          </p>

          <h3 id="docs-faq">FAQ</h3>
          <h4>Why did my sell revert?</h4>
          <p>
            The pool likely has no liquidity in that direction — common for new or thin pools,
            especially when the quote side is small. Try a smaller amount, or wait for more
            liquidity. A reverted simulation costs no gas and moves no funds.
          </p>
          <h4>Why does the pair matter?</h4>
          <p>
            Your token only trades against its quote asset. Price, fees and liquidity all live in
            that pair, so a quote nobody holds means nobody can easily buy.
          </p>
          <h4>What do I need to launch or trade?</h4>
          <p>
            A wallet on Elysium (Chain ID 99901) with a little HYPE for gas, plus the quote asset
            itself if you first-buy or swap with an ERC-20 quote.
          </p>
          <h4>Why does my token say INDEXING?</h4>
          <p>
            Montra hasn't indexed the launch yet. The card checks automatically and flips to LIVE
            once indexed. The token itself is already on-chain and tradable in its pool.
          </p>
          <h4>What does the Not official badge mean?</h4>
          <p>
            A token whose name or symbol is TRAX and that was launched through
            this website by a third party carries a <b>Not official</b> badge
            in Markets, Your launches, Claim fees and Swap, and on its token
            page. It is not the official TRAX token. The official TRAX token,
            launched by the official TRAX deployer wallet, does not carry this
            badge. A TRAX-named token
            launched somewhere else does not get this badge here, so the
            absence of a badge is not proof of authenticity — always verify
            contract addresses from official TRAX channels.
          </p>
          <h4>Is TRAX custodial?</h4>
          <p>
            No. The site never holds your keys or funds. Every launch, swap and claim is a
            transaction you approve in your own wallet, simulated before you're asked to sign.
          </p>
          <h4>Risks</h4>
          <p>
            Meme tokens are extremely volatile and most go to zero. Nothing here is financial
            advice. Verify contract addresses, understand the pair and fee tier, and do your own
            research before launching or trading.
          </p>

          <h3 id="docs-contracts">Contracts</h3>
          <ul className="docs-contracts">
            <li><span>Montra factory</span><code>0x38D3ef3A06D18fA3286Fb5dEAfe611be725fcD15</code></li>
            <li><span>Montra hook</span><code>0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec</code></li>
            <li><span>Montra router</span><code>0xc6e9a8e1a99023b67067b8a3605403b8d7b3a157</code></li>
            <li><span>Platform fee wallet (1% split)</span><code>0x49c8a3823c5b0ef47b589c0ded492e55dd474de7</code></li>
            <li><span>Network</span><code>Elysium · Chain ID 99901 · RPC https://rpc.elysium.kinetiq.xyz</code></li>
          </ul>
        </article>
      </div>
    </section>
  );
}
