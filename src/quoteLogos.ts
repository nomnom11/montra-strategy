// Real logo for every Montra quote asset (54/54, verified 200 + image/*).
// Sources: Montra official asset logos (montramarkets.xyz/logos/assets),
// Montra composites metadata images, and launched-token metadata images.
const QUOTE_LOGOS: Record<string, string> = {
  // Crypto & Elysium
  "0x0000000000000000000000000000000000000000": "https://montramarkets.xyz/logos/assets/HYPE.svg", // HYPE
  "0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0": "https://montramarkets.xyz/logos/assets/KNTQ.svg", // KNTQ
  // Stocks
  "0x11265018bf2d5a99fb71efae73ad670203c1df44": "https://montramarkets.xyz/logos/assets/wNVDAx.svg", // wNVDAx
  "0x437c847644ff22cbcf0ea56896aa25504aad93b4": "https://montramarkets.xyz/logos/assets/wSPYx.svg", // wSPYx
  "0x7559191f12413d122493fe43de6d0b4544c6579f": "https://montramarkets.xyz/logos/assets/EQTSLA.svg", // EQTSLA
  "0x8264c91cedfe6cc078116083d5a3e198c16b1898": "https://montramarkets.xyz/logos/assets/EQSPCX.svg", // EQSPCX
  "0x9039ebd84ee2a0e198eb265e692390762995872c": "https://montramarkets.xyz/logos/assets/wQQQx.png", // wQQQx
  "0xc4be5f25dfaa81ed188db01fee37e2ed4163c8d5": "https://montramarkets.xyz/logos/assets/NVDA3L.svg", // xyz:NVDA3L
  "0xc03449cd7633b2fbe33c3b9ab49e7420f32b0b83": "https://montramarkets.xyz/logos/assets/ANT3L.svg", // xyz:ANT3L
  "0x529f5b123d6782f0a09f59587bc87d86adc65652": "https://montramarkets.xyz/logos/assets/EQANT.svg", // EQANT
  // Launched on Montra
  "0x063f7cc5339f92a5fd7baf3d22233044fda1f327": "https://api.montramarkets.xyz/metadata/43e7a49c-c227-4fed-a5a9-d598ffc83073/image", // MONTRA
  // Crypto & Elysium
  "0x248888d396a546a69a188f3deb476964e581e9d0": "https://montramarkets.xyz/logos/assets/kHYPE.svg", // kHYPE
  // Composites
  "0x6b248cc3b33f9ca98bfe64fa2f46e18379c0caa4": "https://composites.montramarkets.xyz/c/0x6b248cc3b33f9ca98bfe64fa2f46e18379c0caa4/image.png", // ELON
  "0x78688be7f30a2c57614ea3ac62ad48bcc8c69806": "https://composites.montramarkets.xyz/c/0x78688be7f30a2c57614ea3ac62ad48bcc8c69806/image.png", // BEDROCK
  "0x78dcc3cd151357faf207bdc126bef46ef5d01df1": "https://composites.montramarkets.xyz/c/0x78dcc3cd151357faf207bdc126bef46ef5d01df1/image.png", // COMPUTE
  // Stablecoin
  "0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65": "https://montramarkets.xyz/logos/assets/USDC.svg", // USDC
  // Composites
  "0xc76051ec06d24f434d8cca2929c90af32fee3a66": "https://composites.montramarkets.xyz/c/0xc76051ec06d24f434d8cca2929c90af32fee3a66/image.png", // MEGACAP
  // Crypto & Elysium
  "0xe9c29585eae4b9a55b02a9605aea892b40d972e8": "https://montramarkets.xyz/logos/assets/UBTC.svg", // UBTC
  // Launched on Montra
  "0xd12609ddb1cd18280c7c14fb2cb5091cfea37f2d": "https://api.montramarkets.xyz/metadata/2a7a4bcd-5860-4bda-a11c-5da9d531e6e0/image", // LiquidV
  "0x547a2a9c5af6e4372ead794e80eaf3f42dbbaaac": "https://api.montramarkets.xyz/metadata/09d252ad-5d1a-4bbb-b5f5-c37bb29d0e61/image", // BLOB
  "0x6d1523348ad84210ee51d08676618ff5dd2b2819": "https://sumo-ipfs.quicknode-ipfs.com/ipfs/QmWteNRvhV9NSuPX2vhnURdZBQLDY8K2s99DKRtBLqnaSP", // UNSEEN
  "0x5ebd8efb0ff0387702365ec0baccda20621f54eb": "https://gateway.pinata.cloud/ipfs/bafkreias6e5lhl3cwevx5salexxxqj4fyqat5xjwvwyng47xetr6df4gvu", // YTR
  "0xe9c952cd198ff412113a465d34ff2c233f6f4ca1": "https://ipfs.filebase.io/ipfs/bafybeigkh32oynlsnslf2uq3eqg72oixwwxrsrd53fgyddev5gnsosblze", // NUM
  "0x32193afd14c53f12c45a4c04eca9f7ba98e3ec71": "https://api.montramarkets.xyz/metadata/bad9f047-d9d6-41c5-88f1-827ae4b90665/image", // EACCAT
  "0x21436b58f67724025a53c396f796dcd50c6d4f44": "https://api.montramarkets.xyz/metadata/69a1dc14-2417-406b-a8f5-26baa39673cc/image", // PORTED
  "0xd662d66ec991a3eae4ecbda34327264c53d4cf38": "https://api.montramarkets.xyz/metadata/c4d2c5a0-15b0-439d-806b-78ad93d20885/image", // CHAMELEON
  // Stocks
  "0x85854e22a602fff395240d0739d42e51f542018a": "https://montramarkets.xyz/logos/assets/EQMU.svg", // EQMU
  // Launched on Montra
  "0x649607c1d577d9c963e978cbcc7734c16b2320e7": "https://ipfs.filebase.io/ipfs/QmPSwXs3Q1E88UN3yFkpxKfn1P9EqjTkwd1Doc5SjGoPm7", // SOLVE
  "0x74f811f35134d73221e5491135e4c8f963316953": "https://ipfs.filebase.io/ipfs/bafkreih2l46apd4iencjsoicthek2xqup7td3jddrl3mkct5fibctovrbq", // AGI
  // Stocks
  "0x5ceff5c7316067b81b537a9ae011d6882f0a558a": "https://montramarkets.xyz/logos/assets/EQNVDA.svg", // EQNVDA
  "0xacc8303c19a7d686339304405e0519fc14f90b87": "https://montramarkets.xyz/logos/assets/EQSPY.svg", // EQSPY
  "0x6c4a8a4712c8deb7d14b97a35c6e96d2e83ae1b7": "https://montramarkets.xyz/logos/assets/EQQQQ.svg", // EQQQQ
  "0x6a62e27ea23a933990e3b444cc23809314e9991b": "https://montramarkets.xyz/logos/assets/EQMETA.svg", // EQMETA
  "0x60f8bf68d4b85cb9079fe68742edad328d35f004": "https://montramarkets.xyz/logos/assets/EQAAPL.svg", // EQAAPL
  "0xa98485140bc6d87c74b5fd59d11f086221cef0bc": "https://montramarkets.xyz/logos/assets/EQAMZN.svg", // EQAMZN
  "0x3adb8e7a4eda0a1581b59aa168aa5dbcb2880f51": "https://montramarkets.xyz/logos/assets/EQGOOG.svg", // EQGOOG
  "0x05a297057bc92cea0259d87901a65284e2e32026": "https://montramarkets.xyz/logos/assets/EQMSFT.svg", // EQMSFT
  // Composites
  "0xbc1f4daabab87ceee6f9c96eefcd8134bdda9583": "https://composites.montramarkets.xyz/c/0xbc1f4daabab87ceee6f9c96eefcd8134bdda9583/image.png", // AIB
  // Crypto & Elysium
  "0xce59a78cc1646401d7ca95581f9b3bb2d32acb0f": "https://montramarkets.xyz/logos/assets/Anon.png", // Anon
  "0xc967a6f64684f663e2df6a43b5a1746b2b582f8e": "https://montramarkets.xyz/logos/assets/NEST.svg", // NEST
  // Composites
  "0xc445bd967aa6a9223a72039fb4de8b45bd35b091": "https://composites.montramarkets.xyz/c/0xc445bd967aa6a9223a72039fb4de8b45bd35b091/image.png", // Montq
  "0x3682cd0953f5447b0d130e647efff6159118985f": "https://composites.montramarkets.xyz/c/0x3682cd0953f5447b0d130e647efff6159118985f/image.png", // HOPE
  // Crypto & Elysium
  "0x0f79931689af199e7cf868ed1107bba2c83c68f7": "https://montramarkets.xyz/logos/assets/VOLTA.svg", // VOLTA
  // Stocks
  "0x455dd9857dfc2cd599da185be0203ba8bb456603": "https://montramarkets.xyz/logos/assets/wSKHYx.png", // wSKHYx
  // Composites
  "0x5a4e29bffc1475b61cde0034181edbfde1983ddd": "https://composites.montramarkets.xyz/c/0x5a4e29bffc1475b61cde0034181edbfde1983ddd/image.png", // MM
  "0x5d37c1a8ece18045eff2ac8ea1ad6d14a3ec812d": "https://composites.montramarkets.xyz/c/0x5d37c1a8ece18045eff2ac8ea1ad6d14a3ec812d/image.png", // AI
  // Stocks
  "0xd4012d8b8095345cf3a83a7c118bbcf58f617079": "https://montramarkets.xyz/logos/assets/wMUx.png", // wMUx
  // Crypto & Elysium
  "0xe792555c82f3992d33311c6f81ac27d6f0b44384": "https://montramarkets.xyz/logos/assets/KALOS.svg", // KALOS
  "0x46b131573ca7c2674b652bbeb7fc16d530396aec": "https://montramarkets.xyz/logos/assets/PURR.svg", // PURR
  "0x7a66a75fe41bc26867c17fe1bc7d1c076ebd4ecd": "https://montramarkets.xyz/logos/assets/UETH.svg", // UETH
  "0xd78ec40ac7412069ca0f223413c7e5e1d18f4315": "https://montramarkets.xyz/logos/assets/USOL.svg", // USOL
  "0x24753e9e8e4448a84985f2400e55dd0d64153b86": "https://montramarkets.xyz/logos/assets/CATBAL.svg", // CATBAL
  "0x814ac1e6364692dcdc703e7b99e3dfa75d925d13": "https://montramarkets.xyz/logos/assets/JEFF.svg", // JEFF
  "0xadc16e7276f7592f9d5d8c1f932727883ce42676": "https://montramarkets.xyz/logos/assets/INT.svg" // INT
};

export const quoteLogo = (address?: string) =>
  address ? QUOTE_LOGOS[address.toLowerCase()] : undefined;
