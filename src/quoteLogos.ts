// Montra's API quote object carries no logo, so known quote tokens are
// mapped to their Montra metadata image here.
const QUOTE_LOGOS: Record<string, string> = {
  "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac":
    "https://api.montramarkets.xyz/metadata/09d252ad-5d1a-4bbb-b5f5-c37bb29d0e61/image", // BLOB
  "0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d":
    "https://api.montramarkets.xyz/metadata/2a7a4bcd-5860-4bda-a11c-5da9d531e6e0/image", // LiquidV
  "0x063f7cc5339f92a5fd7baf3d22233044fda1f327":
    "https://api.montramarkets.xyz/metadata/43e7a49c-c227-4fed-a5a9-d598ffc83073/image" // MONTRA
};

export const quoteLogo = (address?: string) =>
  address ? QUOTE_LOGOS[address.toLowerCase()] : undefined;
