// Persisted "Claimed" status for fee / holder-reward claims.
//
// After a successful claim the Montra API can lag behind the chain, so a
// reload may briefly show the old claimable amount again. We remember the
// claim (per wallet + token) together with the fee baseline at claim time:
// while no new fees have accrued beyond that baseline the card stays in the
// Claimed state; once new fees arrive the Claim button returns with only
// the new amount.
export type ClaimKind = "fees" | "holders";

export type ClaimedRecord = {
  amount: string; // raw units claimed by this wallet
  baselineFees?: string; // stats.creatorFees at claim time (fees kind)
  baselineClaimed?: string; // stats.creatorClaimed at claim time
  baselineTotalClaimable?: string; // whole-pool claimable at claim time
  at: number;
  tx?: string;
};

const STORAGE_KEY = "montra-strategy.claimed.v1";

const recordKey = (wallet: string, token: string, kind: ClaimKind) =>
  `${wallet.toLowerCase()}:${token.toLowerCase()}:${kind}`;

export function readClaimedRecords(): Record<string, ClaimedRecord> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function getClaimedRecord(
  wallet: string,
  token: string,
  kind: ClaimKind,
  records: Record<string, ClaimedRecord> = readClaimedRecords()
): ClaimedRecord | undefined {
  if (!wallet || !token) return undefined;
  return records[recordKey(wallet, token, kind)];
}

export function saveClaimedRecord(
  wallet: string,
  token: string,
  kind: ClaimKind,
  record: ClaimedRecord
): Record<string, ClaimedRecord> {
  const records = readClaimedRecords();
  records[recordKey(wallet, token, kind)] = record;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  } catch {
    /* storage unavailable; in-memory state still shows Claimed */
  }
  return records;
}
