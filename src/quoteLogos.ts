// Montra's API quote object carries no logo, so known quote tokens are
// mapped to their Montra metadata image here.
const QUOTE_LOGOS: Record<string, string> = {
  "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac":
    "https://api.montramarkets.xyz/metadata/09d252ad-5d1a-4bbb-b5f5-c37bb29d0e61/image", // BLOB
  "0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d":
    "https://api.montramarkets.xyz/metadata/2a7a4bcd-5860-4bda-a11c-5da9d531e6e0/image", // LiquidV
  "0x063f7cc5339f92a5fd7baf3d22233044fda1f327":
    "https://api.montramarkets.xyz/metadata/43e7a49c-c227-4fed-a5a9-d598ffc83073/image", // MONTRA
  "0x6d1523348ad84210ee51d08676618ff5dd2b2819":
    "https://sumo-ipfs.quicknode-ipfs.com/ipfs/QmWteNRvhV9NSuPX2vhnURdZBQLDY8K2s99DKRtBLqnaSP", // UNSEEN
  "0x5ebd8efb0ff0387702365ec0baccda20621f54eb":
    "https://gateway.pinata.cloud/ipfs/bafkreias6e5lhl3cwevx5salexxxqj4fyqat5xjwvwyng47xetr6df4gvu", // YTR
  "0x32193afd14c53f12c45a4c04eca9f7ba98e3ec71":
    "https://api.montramarkets.xyz/metadata/bad9f047-d9d6-41c5-88f1-827ae4b90665/image", // EACCAT
  "0xd662d66ec991a3eae4ecbda34327264c53d4cf38":
    "https://api.montramarkets.xyz/metadata/c4d2c5a0-15b0-439d-806b-78ad93d20885/image", // CHAMELEON
  "0xe9c952cd198ff412113a465d34ff2c233f6f4ca1":
    "https://ipfs.filebase.io/ipfs/bafybeigkh32oynlsnslf2uq3eqg72oixwwxrsrd53fgyddev5gnsosblze" // NUM
};

export const quoteLogo = (address?: string) =>
  address ? QUOTE_LOGOS[address.toLowerCase()] : undefined;
