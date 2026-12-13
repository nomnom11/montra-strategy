import {
  createPublicClient,
  defineChain,
  http,
  parseAbi,
  stringToHex,
  zeroHash,
  type Abi,
  type Address,
  type Hex
} from "viem";

import factoryAbiJson from "./abis/LaunchFactory.json";
import termsAbiJson from "./abis/LaunchTerms.json";

const REGISTRY = "0xF1E2FA75422F889e565F3142bdbf60B28dce2aa7" as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const registryAbi = [{
  type: "function",
  name: "get",
  stateMutability: "view",
  inputs: [{ name: "key", type: "bytes32" }],
  outputs: [{ name: "", type: "address" }]
}] as const;

// The terms book's errors join the factory's so a refusal reads by name.
const factoryAbi = [
  ...(factoryAbiJson as Abi),
  ...(termsAbiJson as Abi).filter((entry) => entry.type === "error")
] as Abi;
const termsAbi = termsAbiJson as Abi;

const erc20Abi = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)"
]);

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
  transport: http()
});

export type LaunchParams = {
  name: string;
  symbol: string;
  metadataURI: string;
  profile: {
    logo: string;
    description: string;
    socials: {
      telegram: string;
      twitter: string;
      discord: string;
      website: string;
      extra: string;
    };
  };
  configId: bigint;
  supply: bigint;
  salt: Hex;
  feeRecipients: Address[];
  feeShares: number[];
  firstBuyAmount: bigint;
  firstBuyMinOut: bigint;
  permit: {
    deadline: bigint;
    v: number;
    r: Hex;
    s: Hex;
  };
};

// launchWith choice (Montra terms book): the quote pair plus the book's
// epoch/shape/tier/window ids and the pair's current opening tick.
export type LaunchChoice = {
  quote: Address;
  epoch: number;
  shape: number;
  tier: number;
  window: number;
  openTick: number;
  slackTicks: number;
  ext: Hex;
};

type MenuOfResult = [
  { openTick: number },
  { shapeId: number; exists: boolean },
  unknown,
  { totalFeePips: number }[],
  number[],
  unknown,
  number[],
  boolean
];

export async function runLaunchPreflight(
  account: Address,
  params: LaunchParams,
  expectedConfig: { baseSupply: bigint; totalFeePips: bigint; quoteAddress: Address },
  choice: LaunchChoice
) {
  if (params.feeRecipients.length !== params.feeShares.length) {
    throw new Error("Fee recipients and fee shares must have equal lengths.");
  }

  if (!/^0x[0-9a-fA-F]{64}$/.test(params.salt)) {
    throw new Error("Invalid launch salt.");
  }

  if (params.configId !== 0n) {
    throw new Error("launchWith requires configId 0; the choice names the terms.");
  }

  if (choice.quote.toLowerCase() !== expectedConfig.quoteAddress.toLowerCase()) {
    throw new Error("Choice quote differs from the selected configuration.");
  }

  const factoryAddress = await publicClient.readContract({
    address: REGISTRY,
    abi: registryAbi,
    functionName: "get",
    args: [stringToHex("factory", { size: 32 })]
  });

  if (factoryAddress.toLowerCase() === ZERO_ADDRESS.toLowerCase()) {
    throw new Error("Registry returned a zero Factory address.");
  }

  const factoryCode = await publicClient.getBytecode({ address: factoryAddress });
  if (!factoryCode || factoryCode === "0x") {
    throw new Error("Factory address from Registry has no contract bytecode.");
  }

  const [enabled, launchFeeRaw, bookAddress] = await Promise.all([
    publicClient.readContract({
      address: factoryAddress,
      abi: factoryAbi,
      functionName: "launchEnabled"
    }),
    publicClient.readContract({
      address: factoryAddress,
      abi: factoryAbi,
      functionName: "launchFee"
    }),
    publicClient.readContract({
      address: factoryAddress,
      abi: factoryAbi,
      functionName: "terms"
    })
  ]);

  const launchFee = launchFeeRaw as bigint;

  if (!enabled) {
    throw new Error("Factory launch is currently disabled.");
  }

  // Re-read the terms book on-chain: fresh epoch/openTick, and the selected
  // shape/tier/window must still be offered for this quote.
  const [epochRaw, menuRaw] = await Promise.all([
    publicClient.readContract({
      address: bookAddress as Address,
      abi: termsAbi,
      functionName: "EPOCH"
    }),
    publicClient.readContract({
      address: bookAddress as Address,
      abi: termsAbi,
      functionName: "menuOf",
      args: [choice.quote]
    })
  ]);

  const [line, menu, , offeredTiers, tierIds, , windowIds, plain] =
    menuRaw as unknown as MenuOfResult;

  if (!menu.exists) {
    throw new Error("Quote is not listed in the Montra terms book.");
  }

  if (choice.shape !== menu.shapeId) {
    throw new Error("Selected shape is no longer offered for this quote. Reload the configuration.");
  }

  const tierIndex = tierIds.indexOf(choice.tier);
  if (tierIndex < 0 || BigInt(offeredTiers[tierIndex].totalFeePips) !== expectedConfig.totalFeePips) {
    throw new Error("Selected fee tier is no longer offered for this quote. Reload the configuration.");
  }

  if (choice.window === 0 ? !plain : !windowIds.includes(choice.window)) {
    throw new Error("Selected anti-snipe window is no longer offered for this quote. Reload the configuration.");
  }

  const freshChoice: LaunchChoice = {
    quote: choice.quote,
    epoch: Number(epochRaw),
    shape: choice.shape,
    tier: choice.tier,
    window: choice.window,
    openTick: line.openTick,
    slackTicks: 200,
    ext: zeroHash
  };

  const isNativeQuote = choice.quote.toLowerCase() === ZERO_ADDRESS.toLowerCase();

  if (!isNativeQuote && params.firstBuyAmount > 0n) {
    const [balance, allowance] = await Promise.all([
      publicClient.readContract({
        address: choice.quote,
        abi: erc20Abi,
        functionName: "balanceOf",
        args: [account]
      }),
      publicClient.readContract({
        address: choice.quote,
        abi: erc20Abi,
        functionName: "allowance",
        args: [account, factoryAddress]
      })
    ]);

    if (balance < params.firstBuyAmount) {
      throw new Error("Not enough quote token balance for the First Buy.");
    }
    if (allowance < params.firstBuyAmount) {
      throw new Error("Quote token allowance is not enough yet. Click the Approve button for the selected quote first, then run Preflight again.");
    }
  }

  const value = launchFee + (isNativeQuote ? params.firstBuyAmount : 0n);

  const predictedToken = await publicClient.readContract({
    address: bookAddress as Address,
    abi: termsAbi,
    functionName: "predictToken",
    args: [account, params.salt, freshChoice.shape]
  });

  const simulation = await publicClient.simulateContract({
    account,
    address: factoryAddress,
    abi: factoryAbi,
    functionName: "launchWith",
    args: [params, freshChoice],
    value
  });

  const [estimatedGas, gasPrice] = await Promise.all([
    publicClient.estimateContractGas({
      account,
      address: factoryAddress,
      abi: factoryAbi,
      functionName: "launchWith",
      args: [params, freshChoice],
      value
    }),
    publicClient.getGasPrice()
  ]);
  const estimatedGasCost = estimatedGas * gasPrice;

  return {
    factoryAddress,
    success: true as const,
    predictedToken,
    value,
    launchFee,
    firstBuyAmount: params.firstBuyAmount,
    configId: params.configId,
    choice: freshChoice,
    estimatedGas,
    gasPrice,
    estimatedGasCost,
    simulationResult: simulation.result
  };
}
