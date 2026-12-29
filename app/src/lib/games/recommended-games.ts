/**
 * Games that are free to download from the people who make them: open source, or given away by
 * their owner. Every address, size and SHA-256 was checked on 2026-12-25. Never add a game here
 * that is only free because somebody copied it.
 */
export type RecommendedFile = { url: string; bytes: number; sha256: string };
export type RecommendedGame = {
  list: "strategy" | "action" | "worlds" | "classics";
  id: string;
  title: string;
  version: string;
  license: string;
  date: string;
  page: string;
  windows: RecommendedFile[];
  mac: RecommendedFile[];
};
/** Lists added before this day are read again, so they get the versions below. */
export const RECOMMENDED_CHECKED = Date.parse("2026-12-25T00:00:00Z");

export const RECOMMENDED_GAMES: RecommendedGame[] = [
  {
    list: "strategy",
    id: "0ad",
    title: "0 A.D.",
    version: "0.28.0",
    license: "GPL-2.0, CC BY-SA 3.0",
    date: "2026-02-18",
    page: "https://play0ad.com/",
    windows: [
      {
        url: "https://releases.wildfiregames.com/0ad-0.28.0-win64.exe",
        bytes: 1616727146,
        sha256: "9b5e1a16d4e0df9c84e052f56fb75da69518d5634c88d2b38db69baee63c16a1",
      },
    ],
    mac: [
      {
        url: "https://releases.wildfiregames.com/0ad-0.28.0-macos-aarch64.dmg",
        bytes: 1748348773,
        sha256: "8c53566123fed9a79766c364e543d6e9dc7c84f642c78d2bb5892eeea9c4c052",
      },
      {
        url: "https://releases.wildfiregames.com/0ad-0.28.0-macos-x86_64.dmg",
        bytes: 1751332894,
        sha256: "3d30cbafb293fb1178c08075ed8336d1dbfb1090d3702ada76092e85e9c4f076",
      },
    ],
  },
  {
    list: "strategy",
    id: "wesnoth",
    title: "Battle for Wesnoth",
    version: "1.18.8",
    license: "GPL-2.0",
    date: "2026-08-18",
    page: "https://www.wesnoth.org/",
    windows: [
      {
        url: "https://downloads.sourceforge.net/project/wesnoth/wesnoth-1.18/wesnoth-1.18.8/wesnoth-1.18.8-win64.exe",
        bytes: 440965176,
        sha256: "464a2edfce8a0fe08e9956a363785938970254ee385672388bb8ba3556d8a09c",
      },
    ],
    mac: [
      {
        url: "https://downloads.sourceforge.net/project/wesnoth/wesnoth-1.18/wesnoth-1.18.8/Wesnoth_1.18.8.dmg",
        bytes: 480875512,
        sha256: "aba4db430e18ed9bad7e98e645c620766be0757fbf03eb48d8205eb73471ee15",
      },
    ],
  },
  {
    list: "strategy",
    id: "openttd",
    title: "OpenTTD",
    version: "16.0",
    license: "GPL-2.0",
    date: "2026-12-19",
    page: "https://www.openttd.org/",
    windows: [
      {
        url: "https://cdn.openttd.org/openttd-releases/16.0/openttd-16.0-windows-win64.exe",
        bytes: 9306968,
        sha256: "0eedc0cc763c96b13ff10d0b9449a366098cf00d99d4976fec7e7b906a30eba7",
      },
    ],
    mac: [
      {
        url: "https://cdn.openttd.org/openttd-releases/16.0/openttd-16.0-macos-universal.dmg",
        bytes: 14962648,
        sha256: "a8a248e06e91882862a1ece786f6fe8811c66c91ede94a62db2e107247e5e510",
      },
    ],
  },
  {
    list: "strategy",
    id: "warzone-2100",
    title: "Warzone 2100",
    version: "4.7.0",
    license: "GPL-2.0",
    date: "2026-04-07",
    page: "https://wz2100.net/",
    windows: [
      {
        url: "https://github.com/Warzone2100/warzone2100/releases/download/4.7.0/warzone2100_win_installer.exe",
        bytes: 389464648,
        sha256: "80ee0913413bdf9b6edef8c53a31f89e6613db3b7324cdd98cae8d3cd571b7cf",
      },
    ],
    mac: [
      {
        url: "https://github.com/Warzone2100/warzone2100/releases/download/4.7.0/warzone2100_macOS_universal.zip",
        bytes: 1118311765,
        sha256: "a7d8152bdcc3c1d26c6ced2debe93e7995bf6c2125142093d9ab2834ebdd8507",
      },
    ],
  },
  {
    list: "strategy",
    id: "widelands",
    title: "Widelands",
    version: "1.3.1",
    license: "GPL-2.0",
    date: "2026-02-22",
    page: "https://www.widelands.org/",
    windows: [
      {
        url: "https://github.com/widelands/widelands/releases/download/v1.3.1/Widelands-1.3.1-x64.exe",
        bytes: 458701881,
        sha256: "c8f335006c2900ef4943f91f5d51ea35d048a08d741631e518c5f42323aa68c6",
      },
    ],
    mac: [
      {
        url: "https://github.com/widelands/widelands/releases/download/v1.3.1/Widelands-1.3.1-macOS12_arm64.dmg",
        bytes: 594378942,
        sha256: "f68d29fbeaf2f61c4b94c91956bf454b65734937b7951fb116dd5692f320395c",
      },
      {
        url: "https://github.com/widelands/widelands/releases/download/v1.3.1/Widelands-1.3.1-macOS12_x86.dmg",
        bytes: 560032404,
        sha256: "7f01ec51081a397de05fb9094424d5a2a735ff12fa501a5fb725934f30adc301",
      },
    ],
  },
  {
    list: "strategy",
    id: "freeorion",
    title: "FreeOrion",
    version: "0.5.1.2",
    license: "GPL-2.0, CC BY-SA 3.0",
    date: "2026-02-26",
    page: "https://www.freeorion.org/",
    windows: [
      {
        url: "https://github.com/freeorion/freeorion/releases/download/v0.5.1.2/FreeOrion_v0.5.1.2_Win32_Setup.exe",
        bytes: 191777564,
        sha256: "2788f7283bd04987d4bb27984e3a1c24ff5455146b66ee77b89d2aca71cd0907",
      },
    ],
    mac: [
      {
        url: "https://github.com/freeorion/freeorion/releases/download/v0.5.1.2/FreeOrion_v0.5.1.2_MacOSX_10.15_arm64.dmg",
        bytes: 187793733,
        sha256: "1ff2aa3c1c3f2c80b65f3cd4f4f79608e48fb7d6db08431d8d8e4da17da4e6c7",
      },
      {
        url: "https://github.com/freeorion/freeorion/releases/download/v0.5.1.2/FreeOrion_v0.5.1.2_MacOSX_10.15_x86_64.dmg",
        bytes: 189330845,
        sha256: "5dcd2f1170284b609aab9769b9ae7d0dd6d78d8c24a724c4a716acb0ef2bc875",
      },
    ],
  },
  {
    list: "action",
    id: "supertuxkart",
    title: "SuperTuxKart",
    version: "1.5",
    license: "GPL-3.0",
    date: "2025-10-20",
    page: "https://supertuxkart.net/",
    windows: [
      {
        url: "https://github.com/supertuxkart/stk-code/releases/download/1.5/SuperTuxKart-1.5-installer-x86_64.exe",
        bytes: 723247478,
        sha256: "a1260ebb73dd9da13ec3e37f526f29e494b3b66c00c05fd70767b30a4497d95e",
      },
    ],
    mac: [
      {
        url: "https://github.com/supertuxkart/stk-code/releases/download/1.5/SuperTuxKart-1.5-mac-signed.zip",
        bytes: 750212461,
        sha256: "c266acdb8a63a3fe30f52652d9b749f5beba4abeb9e54382fbb934b00c53b303",
      },
    ],
  },
  {
    list: "action",
    id: "xonotic",
    title: "Xonotic",
    version: "0.8.6",
    license: "GPL-3.0",
    date: "2023-06-20",
    page: "https://xonotic.org/",
    windows: [
      {
        url: "https://dl.xonotic.org/xonotic-0.8.6.zip",
        bytes: 1238439495,
        sha256: "50850f8d800e7499722f6ea61e478e96464a375494b5a24da93aa0598cbe964d",
      },
    ],
    mac: [
      {
        url: "https://dl.xonotic.org/xonotic-0.8.6.zip",
        bytes: 1238439495,
        sha256: "50850f8d800e7499722f6ea61e478e96464a375494b5a24da93aa0598cbe964d",
      },
    ],
  },
  {
    list: "action",
    id: "supertux",
    title: "SuperTux",
    version: "0.7.0.1",
    license: "GPL-3.0",
    date: "2026-11-22",
    page: "https://www.supertux.org/",
    windows: [
      {
        url: "https://github.com/SuperTux/supertux/releases/download/v0.7.0.1/SuperTux-v0.7.0.1-win64.msi",
        bytes: 313713628,
        sha256: "4b3891e8a2071fbeea2218afa481a532999e3e4609dccddcb1687e6289e45690",
      },
    ],
    mac: [
      {
        url: "https://github.com/SuperTux/supertux/releases/download/v0.7.0.1/SuperTux-v0.7.0.1-Darwin-arm64.dmg",
        bytes: 294560199,
        sha256: "a264fe0856343a3164b6c22c9ebcf2bc90d147da85d6c373e0101f433eb295fb",
      },
      {
        url: "https://github.com/SuperTux/supertux/releases/download/v0.7.0.1/SuperTux-v0.7.0.1-Darwin-x86_64.dmg",
        bytes: 294798506,
        sha256: "47fae48c3cd192ffa136f1e1dfee51f680d482372124ffad756355827e42a89a",
      },
    ],
  },
  {
    list: "worlds",
    id: "luanti",
    title: "Luanti",
    version: "5.18.1",
    license: "LGPL-2.1, CC BY-SA 3.0",
    date: "2026-12-01",
    page: "https://www.luanti.org/",
    windows: [
      {
        url: "https://github.com/luanti-org/luanti/releases/download/5.18.1/luanti-5.18.1-win64.zip",
        bytes: 17822232,
        sha256: "f83e985f3cad0ea69bc121086a15f2fdb726f282ff5e429fe998df91fa33d2fc",
      },
    ],
    mac: [
      {
        url: "https://github.com/luanti-org/luanti/releases/download/5.18.1/luanti_5.18.1_macos12.3_arm64.zip",
        bytes: 13713436,
        sha256: "97d520040c8ac7079b7e085a129be15691c088e0396d00add248603a1891d673",
      },
      {
        url: "https://github.com/luanti-org/luanti/releases/download/5.18.1/luanti_5.18.1_macos12.3_x86_64.zip",
        bytes: 14353828,
        sha256: "f27d22eb62971e3678e7aa114b8bde799e064e4b8fd39d1634ccdc7032197292",
      },
    ],
  },
  {
    list: "worlds",
    id: "veloren",
    title: "Veloren",
    version: "Airshipper 0.14.0",
    license: "GPL-3.0",
    date: "2024-09-12",
    page: "https://veloren.net/",
    windows: [
      {
        url: "https://github.com/veloren/airshipper/releases/download/v0.14.0/airshipper-windows.msi",
        bytes: 15773696,
        sha256: "734ad5707f8baa86a59cf065fdf6657e99d11074f09debbd24018730b39d2cbe",
      },
    ],
    mac: [],
  },
  {
    list: "worlds",
    id: "endless-sky",
    title: "Endless Sky",
    version: "0.11.4",
    license: "GPL-3.0",
    date: "2026-10-31",
    page: "https://endless-sky.github.io/",
    windows: [
      {
        url: "https://github.com/endless-sky/endless-sky/releases/download/v0.11.4/EndlessSky-v0.11.4-win64-setup.exe",
        bytes: 363641033,
        sha256: "9115f319e3b99ce122c8302de415899744ef3475c5a7dcef12edb01117976268",
      },
    ],
    mac: [
      {
        url: "https://github.com/endless-sky/endless-sky/releases/download/v0.11.4/Endless-Sky-v0.11.4.dmg",
        bytes: 379445670,
        sha256: "5c074dabc8cbe6fb55d453d8d7f640320998214dfba4f6a4a9ef5ed7535517cc",
      },
    ],
  },
  {
    list: "worlds",
    id: "naev",
    title: "Naev",
    version: "0.12.6",
    license: "GPL-3.0",
    date: "2025-07-08",
    page: "https://naev.org/",
    windows: [
      {
        url: "https://github.com/naev/naev/releases/download/v0.12.6/naev-0.12.6-win64.exe",
        bytes: 478253661,
        sha256: "5ea2debb5b05c854ddb425db99a1b65c289e71c3b6de39a57360b07c1c3e92d8",
      },
    ],
    mac: [
      {
        url: "https://github.com/naev/naev/releases/download/v0.12.6/naev-0.12.6-macos-universal.dmg",
        bytes: 501044196,
        sha256: "94404ca57426e3dc01d4516a328a161462cb281eff57b6c8f895a65260d6e5c7",
      },
    ],
  },
  {
    list: "worlds",
    id: "shattered-pixel-dungeon",
    title: "Shattered Pixel Dungeon",
    version: "4.0.4",
    license: "GPL-3.0",
    date: "2026-12-17",
    page: "https://shatteredpixel.com/",
    windows: [
      {
        url: "https://github.com/00-Evan/shattered-pixel-dungeon/releases/download/v4.0.4/ShatteredPD-v4.0.4-Windows.zip",
        bytes: 108805052,
        sha256: "54758084b696d9e0c4f2d34c3561566edf6a79aa7c4746bab59a31214aaebd54",
      },
    ],
    mac: [
      {
        url: "https://github.com/00-Evan/shattered-pixel-dungeon/releases/download/v4.0.4/ShatteredPD-v4.0.4-macOS.zip",
        bytes: 109961903,
        sha256: "64234a9649ca697bd3040e3f73eb39f7f910fddd82b2cd3915d08cb4516a0b30",
      },
    ],
  },
  {
    list: "worlds",
    id: "dungeon-crawl-stone-soup",
    title: "Dungeon Crawl Stone Soup",
    version: "0.35.0",
    license: "GPL-2.0",
    date: "2026-12-04",
    page: "https://crawl.develz.org/",
    windows: [
      {
        url: "https://github.com/crawl/crawl/releases/download/0.35.0/dcss-0.35.0-win32-installer.exe",
        bytes: 30254944,
        sha256: "428e2a660f9f2b3de5247cb33090d4f362a001147ab2b5285bb475aa0c4796ea",
      },
    ],
    mac: [
      {
        url: "https://github.com/crawl/crawl/releases/download/0.35.0/dcss-0.35.0-macos-tiles-universal.zip",
        bytes: 39611639,
        sha256: "55f5d405f0e0981e265f17a274196243cb86346a158e81887d86ac02f8a71512",
      },
    ],
  },
  {
    list: "worlds",
    id: "brogue-ce",
    title: "Brogue: Community Edition",
    version: "1.16",
    license: "AGPL-3.0",
    date: "2026-12-07",
    page: "https://github.com/BrogueCE/BrogueCE",
    windows: [
      {
        url: "https://github.com/BrogueCE/BrogueCE/releases/download/v1.16/BrogueCE-v1.16-windows-x86_64.zip",
        bytes: 1833189,
        sha256: "035bcc5f0ec591a6c1c187c404829e8dc52babc35502606a974009d81a80538b",
      },
    ],
    mac: [
      {
        url: "https://github.com/BrogueCE/BrogueCE/releases/download/v1.16/BrogueCE-v1.16-macos-arm64.zip",
        bytes: 7004961,
        sha256: "b549ace880a4b61b2b56160de869513f7fafa842e6276cc0c81315e04315fcd4",
      },
      {
        url: "https://github.com/BrogueCE/BrogueCE/releases/download/v1.16/BrogueCE-v1.16-macos-x86_64.zip",
        bytes: 8505190,
        sha256: "cb3370103a23d56b3b60c1d3868e904e7904dc735ef6c108b773b4b7fda1a232",
      },
    ],
  },
  {
    list: "worlds",
    id: "cataclysm-dda",
    title: "Cataclysm: Dark Days Ahead",
    version: "0.I-1",
    license: "CC BY-SA 3.0",
    date: "2026-09-20",
    page: "https://cataclysmdda.org/",
    windows: [
      {
        url: "https://github.com/CleverRaven/Cataclysm-DDA/releases/download/0.I-1/cdda-windows-with-graphics-and-sounds-x64-2026-09-19-2324.zip",
        bytes: 335606477,
        sha256: "35eef993e969a5dfa08019d43b95944fc5fd4299a962a8e7e62580163175f7aa",
      },
    ],
    mac: [
      {
        url: "https://github.com/CleverRaven/Cataclysm-DDA/releases/download/0.I-1/cdda-osx-with-graphics-universal-2026-09-19-2324.dmg",
        bytes: 157065301,
        sha256: "8c169974d93762d1bedffee75c6847eb70a1d5b05e6448c1b829e314ba8bfaf6",
      },
    ],
  },
  {
    list: "classics",
    id: "marathon",
    title: "Classic Marathon",
    version: "2026-09-30",
    license: "GPL-3.0 engine, free from Bungie",
    date: "2026-10-01",
    page: "https://alephone.lhowon.org/",
    windows: [
      {
        url: "https://github.com/Aleph-One-Marathon/alephone/releases/download/release-20260930/Marathon-20260930-Win.zip",
        bytes: 33591851,
        sha256: "7955753d1ee198b67a53ed598a98713a1cbfbee8b05aa673af99d924b3ee6dc7",
      },
    ],
    mac: [
      {
        url: "https://github.com/Aleph-One-Marathon/alephone/releases/download/release-20260930/Marathon-20260930-Mac.dmg",
        bytes: 39743816,
        sha256: "2506bf67ed463f937811114b4811d5c89cbce6ec69cad453c06f885b80279650",
      },
    ],
  },
  {
    list: "classics",
    id: "marathon-2",
    title: "Classic Marathon 2",
    version: "2026-09-30",
    license: "GPL-3.0 engine, free from Bungie",
    date: "2026-10-01",
    page: "https://alephone.lhowon.org/",
    windows: [
      {
        url: "https://github.com/Aleph-One-Marathon/alephone/releases/download/release-20260930/Marathon2-20260930-Win.zip",
        bytes: 36214686,
        sha256: "d95b0d5769b8d4155246e7d7381d9ff2d966ee6176e22a2bb3a5d5c19cffbacf",
      },
    ],
    mac: [
      {
        url: "https://github.com/Aleph-One-Marathon/alephone/releases/download/release-20260930/Marathon2-20260930-Mac.dmg",
        bytes: 42384851,
        sha256: "b4f651eec05ec9b17b504758dffdd00df90c4253fc1015cfa79488dd8393ee3f",
      },
    ],
  },
  {
    list: "classics",
    id: "marathon-infinity",
    title: "Classic Marathon Infinity",
    version: "2026-09-30",
    license: "GPL-3.0 engine, free from Bungie",
    date: "2026-10-01",
    page: "https://alephone.lhowon.org/",
    windows: [
      {
        url: "https://github.com/Aleph-One-Marathon/alephone/releases/download/release-20260930/MarathonInfinity-20260930-Win.zip",
        bytes: 39183079,
        sha256: "83561068c281a9cdc0596473eb14bad9712152114afa7339e21c735e9798872c",
      },
    ],
    mac: [
      {
        url: "https://github.com/Aleph-One-Marathon/alephone/releases/download/release-20260930/MarathonInfinity-20260930-Mac.dmg",
        bytes: 45562048,
        sha256: "5feafec20d974b25f89b515006ba5c6d73e95de1c8f6725b6d4f44b375a8015e",
      },
    ],
  },
  {
    list: "classics",
    id: "dwarf-fortress-classic",
    title: "Dwarf Fortress Classic",
    version: "53.18",
    license: "Freeware",
    date: "2026-12-17",
    page: "https://www.bay12games.com/dwarves/",
    windows: [
      {
        url: "https://www.bay12games.com/dwarves/df_53_18_win.zip",
        bytes: 16782091,
        sha256: "54e826ea956b931dc36b93ae4e8eb6f4bd978103115f7d9b90657eb23ad0b3d5",
      },
    ],
    mac: [],
  },
];
