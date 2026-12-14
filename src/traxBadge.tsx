import { useEffect, useState } from "react";
import { ShieldAlert } from "lucide-react";

// TRAX impersonation badge.
//
// A token gets the "Not official" badge only when BOTH are true:
//   1. its name or symbol is exactly TRAX (case-insensitive; TRΛX and
//      $TRAX count too), and
//   2. it was launched through this website. Every TRAX launch carries
//      the platform fee split (creator 99% / platform wallet 1% for new
//      launches; 90% / 10% before 14 Dec 2026), so a splitter whose
//      recipients include the platform wallet at 100 or 1000 bps is the
//      on-chain fingerprint of a launch made here.
// Tokens named TRAX that were launched elsewhere are NOT badged.
//
// The official TRAX token has not launched yet. EL designated the wallet
// below as its official deployer: a TRAX-named token created by that wallet
// is official and never carries the badge. OFFICIAL_TRAX_TOKEN can also be
// set to the launched contract address as a second, exact exemption.
export const TRAX_PLATFORM_WALLET =
  "0x49c8a3823c5b0ef47b589c0ded492e55dd474de7";
export const TRAX_CREATOR_FEE_SHARE_BPS = 9900;
export const TRAX_PLATFORM_FEE_SHARE_BPS = 100;
export const OFFICIAL_TRAX_DEPLOYER_WALLET =
  "0x816df0bc5e73d972eb9bc69ae4629515ec8e74f0";
const OFFICIAL_TRAX_TOKEN: string = "";

const API = "https://api.montramarkets.xyz";

export type TraxBadgeCandidate = {
  address: string;
  name?: string;
  symbol?: string;
  recipientKind?: string;
  creator?: string;
};

type SplitterInfo = { recipients?: string[]; shares?: number[] } | null | undefined;

const normalize = (value?: string) =>
  (value ?? "")
    .normalize("NFKD")
    .replace(/[Λλ]/g, "A")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");

export const isTraxNamed = (name?: string, symbol?: string) =>
  normalize(name) === "TRAX" || normalize(symbol) === "TRAX";

export const isOfficialTraxToken = (address?: string) =>
  OFFICIAL_TRAX_TOKEN !== "" &&
  (address ?? "").toLowerCase() === OFFICIAL_TRAX_TOKEN.toLowerCase();

export const isOfficialTraxDeployer = (creator?: string) =>
  (creator ?? "").toLowerCase() === OFFICIAL_TRAX_DEPLOYER_WALLET;

export function splitterLaunchedViaTrax(splitter: SplitterInfo): boolean {
  const recipients = splitter?.recipients ?? [];
  return recipients.some((recipient, i) => {
    if (recipient.toLowerCase() !== TRAX_PLATFORM_WALLET) return false;
    const share = splitter?.shares?.[i];
    return share === undefined || Number(share) === 100 || Number(share) === 1000;
  });
}

export function detailLaunchedViaTrax(detail: unknown): boolean {
  if (!detail || typeof detail !== "object") return false;
  return splitterLaunchedViaTrax(
    (detail as { splitter?: SplitterInfo }).splitter
  );
}

export function shouldShowTraxNotOfficialBadge(args: {
  address?: string;
  name?: string;
  symbol?: string;
  launchedViaTrax?: boolean;
  creator?: string;
}): boolean {
  return (
    args.launchedViaTrax === true &&
    isTraxNamed(args.name, args.symbol) &&
    !isOfficialTraxToken(args.address) &&
    !isOfficialTraxDeployer(args.creator)
  );
}

export function NotOfficialBadge({ compact = false }: { compact?: boolean }) {
  return (
    <span
      className={compact ? "not-official-badge compact" : "not-official-badge"}
      title="Launched through TRAX by a third party. This is not the official TRAX token."
    >
      <ShieldAlert size={compact ? 11 : 12} aria-hidden="true" />
      Not official
    </span>
  );
}

// List endpoints do not carry splitter recipients, so candidate tokens
// (named TRAX, splitter-routed) are verified against the token detail
// endpoint. Only exact TRAX candidates ever trigger a fetch, and results
// are cached for the session.
const notOfficialCache = new Map<string, boolean>();
const notOfficialInFlight = new Map<string, Promise<boolean>>();

function resolveNotOfficial(address: string): Promise<boolean> {
  const key = address.toLowerCase();
  const cached = notOfficialCache.get(key);
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = notOfficialInFlight.get(key);
  if (pending) return pending;
  const request = (async () => {
    const res = await fetch(`${API}/api/tokens/${key}`);
    if (!res.ok) throw new Error(`Montra API error ${res.status}.`);
    const detail = await res.json();
    const badge = shouldShowTraxNotOfficialBadge({
      address: key,
      name: detail?.name,
      symbol: detail?.symbol,
      creator: detail?.creator,
      launchedViaTrax: detailLaunchedViaTrax(detail)
    });
    notOfficialCache.set(key, badge);
    return badge;
  })();
  notOfficialInFlight.set(key, request);
  request
    .catch(() => undefined)
    .finally(() => notOfficialInFlight.delete(key));
  return request;
}

// Returns the set of lowercase token addresses (from the candidates) that
// must carry the Not official badge.
export function useTraxNotOfficialBadges(
  candidates: TraxBadgeCandidate[]
): Set<string> {
  const candidateKey = [
    ...new Set(
      candidates
        .filter(
          (c) =>
            c.address &&
            isTraxNamed(c.name, c.symbol) &&
            (!c.recipientKind || c.recipientKind === "splitter") &&
            !isOfficialTraxToken(c.address) &&
            !isOfficialTraxDeployer(c.creator)
        )
        .map((c) => c.address.toLowerCase())
    )
  ]
    .sort()
    .join(",");
  const [badges, setBadges] = useState<Set<string>>(new Set());

  useEffect(() => {
    const addresses = candidateKey ? candidateKey.split(",") : [];
    let cancelled = false;
    const publish = () => {
      if (!cancelled) {
        setBadges(
          new Set(addresses.filter((a) => notOfficialCache.get(a)))
        );
      }
    };
    publish();
    const missing = addresses.filter((a) => !notOfficialCache.has(a));
    if (missing.length) {
      Promise.all(
        missing.map((a) => resolveNotOfficial(a).catch(() => false))
      ).then(publish);
    }
    return () => {
      cancelled = true;
    };
  }, [candidateKey]);

  return badges;
}
