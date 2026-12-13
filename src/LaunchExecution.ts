import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeEventLog,
  defineChain,
  http,
  parseAbi,
  parseUnits,
  stringToHex,
  type Abi,
  type Address,
  type Hex
} from "viem";

import factoryAbiJson from "./abis/LaunchFactory.json";
import termsAbiJson from "./abis/LaunchTerms.json";
import { runLaunchPreflight, type LaunchChoice, type LaunchParams } from "./LaunchPreflight";

type WalletProvider = {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
};

type ExpectedConfig = {
  baseSupply: bigint;
  totalFeePips: bigint;
  quoteAddress: Address;
};

const REGISTRY = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7" as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
// The terms book's errors join the factory's so a refusal reads by name.
const factoryAbi = [
  ...(factoryAbiJson as Abi),
  ...(termsAbiJson as Abi).filter((entry) => entry.type === "error")
] as Abi;

const elysium = defineChain({
  id: 99901,
  name: "Elysium",
  nativeCurrency: {
    name: "HYPE",
    symbol: "HYPE",
    decimals: 18
  },
  rpcUrls: {
    default: {
      http: ["https://rpc.montramarkets.xyz"]
    }
  }
});

const publicClient = createPublicClient({
  chain: elysium,
  transport: http("https://rpc.montramarkets.xyz")
});

export async function parseQuoteAmount(value: string, quoteAddress: Address): Promise<bigint> {
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) {
    throw new Error("First Buy must be a valid number.");
  }

  const decimals = quoteAddress.toLowerCase() === ZERO_ADDRESS.toLowerCase()
    ? 18
    : await publicClient.readContract({
        address: quoteAddress,
        abi: quoteDecimalsAbi,
        functionName: "decimals"
      });

  if (value.includes(".") && value.split(".")[1].length > decimals) {
    throw new Error(`Maksimal ${decimals} angka desimal.`);
  }

  return parseUnits(value, decimals);
}

const registryAbi = parseAbi([
  "function get(bytes32 key) view returns (address)"
]);

const quoteDecimalsAbi = parseAbi([
  "function decimals() view returns (uint8)"
]);

const erc20Abi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)"
]);

export async function approveQuoteToken(
  provider: WalletProvider,
  account: Address,
  firstBuyAmount: bigint,
  expectedConfig: ExpectedConfig
) {
  if (firstBuyAmount <= 0n) {
    throw new Error("First Buy must be greater than 0 for approval.");
  }

  const tokenAddress = expectedConfig.quoteAddress;

  if (tokenAddress.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    throw new Error("This configuration uses HYPE. No ERC20 approval is needed.");
  }

  const walletClient = createWalletClient({
    chain: elysium,
    transport: custom(provider as any)
  });

  const [chainId, accounts] = await Promise.all([
    walletClient.getChainId(),
    walletClient.requestAddresses()
  ]);

  if (chainId !== 99901) {
    throw new Error("Your wallet must be on the Elysium network.");
  }

  if (!accounts[0] || accounts[0].toLowerCase() !== account.toLowerCase()) {
    throw new Error("Wallet account changed. Reconnect your wallet.");
  }

  const currentFactory = await publicClient.readContract({
    address: REGISTRY,
    abi: registryAbi,
    functionName: "get",
    args: [stringToHex("factory", { size: 32 })]
  });

  if (
    currentFactory.toLowerCase() === ZERO_ADDRESS.toLowerCase()
  ) {
    throw new Error("Factory address does not match the Registry. Reload the configuration.");
  }

  const [balance, allowance] = await Promise.all([
    publicClient.readContract({
      address: tokenAddress,
      abi: erc20Abi,
      functionName: "balanceOf",
      args: [account]
    }),
    publicClient.readContract({
      address: tokenAddress,
      abi: erc20Abi,
      functionName: "allowance",
      args: [account, currentFactory]
    })
  ]);

  if (balance < firstBuyAmount) {
    throw new Error("Not enough quote token balance for the First Buy.");
  }

  if (allowance >= firstBuyAmount) {
    return { success: true as const, alreadyApproved: true as const };
  }

  const hash = await walletClient.writeContract({
    account,
    address: tokenAddress,
    abi: erc20Abi,
    functionName: "approve",
    args: [currentFactory, firstBuyAmount]
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });

  if (receipt.status !== "success") {
    throw new Error(`Approval token quote gagal. Hash: ${hash}`);
  }

  const updatedAllowance = await publicClient.readContract({
    address: tokenAddress,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account, currentFactory]
  });

  if (updatedAllowance < firstBuyAmount) {
    throw new Error("Approval transaction completed, but the allowance is still not enough.");
  }

  return {
    success: true as const,
    alreadyApproved: false as const,
    transactionHash: hash
  };
}

export async function executeLaunch(
  provider: WalletProvider,
  account: Address,
  params: LaunchParams,
  expectedFactoryAddress: Address,
  expectedConfig: ExpectedConfig,
  choice: LaunchChoice
) {
  const walletClient = createWalletClient({
    chain: elysium,
    transport: custom(provider as any)
  });

  const [chainId, accounts] = await Promise.all([
    walletClient.getChainId(),
    walletClient.requestAddresses()
  ]);

  if (chainId !== 99901) {
    throw new Error("Your wallet must be on the Elysium network.");
  }

  if (
    !accounts[0] ||
    accounts[0].toLowerCase() !== account.toLowerCase()
  ) {
    throw new Error("Wallet account changed. Reconnect and run Preflight again.");
  }

  const currentFactory = await publicClient.readContract({
    address: REGISTRY,
    abi: registryAbi,
    functionName: "get",
    args: [stringToHex("factory", { size: 32 })]
  });

  if (
    currentFactory.toLowerCase() !== expectedFactoryAddress.toLowerCase()
  ) {
    throw new Error("The Factory Registry changed. Run Preflight again.");
  }

  if (currentFactory.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    throw new Error("The Registry returned an empty Factory address.");
  }

  // Simulasi ulang memakai salt dan parameter yang sama.
  const freshPreflight = await runLaunchPreflight(
    account,
    params,
    expectedConfig,
    choice
  );

  if (
    freshPreflight.factoryAddress.toLowerCase() !==
    currentFactory.toLowerCase()
  ) {
    throw new Error("The Factory changed during the check. Transaction cancelled.");
  }

  const hash = await walletClient.writeContract({
    account,
    address: currentFactory,
    abi: factoryAbi,
    functionName: "launchWith",
    args: [params, freshPreflight.choice],
    value: freshPreflight.value
  });

  const receipt = await publicClient.waitForTransactionReceipt({ hash });

  if (receipt.status !== "success") {
    throw new Error(`Transaksi gagal. Hash: ${hash}`);
  }

  for (const log of receipt.logs) {
    if (log.address.toLowerCase() !== currentFactory.toLowerCase()) {
      continue;
    }

    try {
      const decoded = decodeEventLog({
        abi: factoryAbi,
        eventName: "TokenLaunched",
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]]
      });

      const args = decoded.args as unknown as {
        token: Address;
        creator: Address;
        poolId: Hex;
        configId: bigint;
      };

      if (args.creator.toLowerCase() !== account.toLowerCase()) {
        continue;
      }

      if (
        args.token.toLowerCase() !==
        String(freshPreflight.predictedToken).toLowerCase()
      ) {
        throw new Error(
          `Token event berbeda dari prediksi. Periksa transaksi: ${hash}`
        );
      }

      return {
        success: true as const,
        transactionHash: hash,
        token: args.token,
        poolId: args.poolId,
        receipt
      };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes("Token event berbeda")
      ) {
        throw error;
      }
    }
  }

  throw new Error(
    `Transaksi berhasil, tetapi event TokenLaunched belum dapat diverifikasi. Hash: ${hash}`
  );
}
