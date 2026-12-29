/**
 * The real pictures of a service or an add-on. Pier ships none of them: each is asked for at its
 * owner's own address when it is shown, and kept with the other pictures on this device. When one
 * doesn't come, the logo stands on its colour, and without a logo Pier's own drawn mark does.
 */
export type Banner = {
  src: string;
  /** Which height of the picture stays in sight where it is cut, in percent. */
  y: number;
  /** Its own colour on the whole: what stands there until it shows. */
  ground: string;
  /** The logo is in it already. */
  signed?: boolean;
};

export type Brand = {
  name: string;
  /** Other names the lists give it, plain. */
  also?: string[];
  banner?: Banner;
  logo?: string;
  /** The colour the logo stands on. */
  ground?: string;
  /** Its own app in Apple's store, for the pictures shown there. */
  app?: number;
};

const BRANDS: readonly Brand[] = [
  {
    name: "Twitch",
    banner: {
      src: "https://play-lh.googleusercontent.com/udEPqwZ_FSBg9n-E8cedM6iKYmDKMCJrhYwQFTa_-y1Q0Tnj3uw7EwQygYvYZzMUZbTFrbpjRwSdcJ3FglfGBw=w1600",
      y: 78,
      ground: "#000000",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/e2/40/86/e240866a-fb12-4db6-770e-eb401d107294/TwitchAppIcon-0-0-1x_U007epad-0-1-0-0-sRGB-0-0-0-85-220.png/512x512bb.png",
    ground: "#9246ff",
    app: 460177396,
  },
  {
    name: "YouTube",
    banner: {
      src: "https://play-lh.googleusercontent.com/_FjKDuJDbhlGIZN7h5rcVY3NfyP8PZATgR-0MKiYz8DeKofTecT57LU-TTlAGiX07vDBIaXDcZiafhHFU4pI1w=w1600",
      y: 50,
      ground: "#363636",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/cf/ba/d3/cfbad38b-4063-8c53-7905-955799cb51fa/logo_youtube_2024_q4_color-0-0-1x_U007emarketing-0-0-0-7-0-0-0-85-220.png/512x512bb.png",
    ground: "#ffffff",
    app: 544007664,
  },
  {
    name: "Spotify",
    banner: {
      src: "https://storage.googleapis.com/pr-newsroom-wp/1/2025/05/Spotify_FTRGenericHeaders_250219_ML_V02-22-2.jpg",
      y: 50,
      ground: "#539674",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/b6/7e/e9/b67ee97c-2d08-5e8d-b010-730e05436421/AppIcon-0-0-1x_U007epad-0-1-0-0-85-220.png/512x512bb.png",
    ground: "#000000",
    app: 324684580,
  },
  {
    name: "Kick",
    also: ["kickcom"],
    banner: {
      src: "https://kick.com/img/kick-social-logo-1600x840.png",
      y: 50,
      ground: "#3bfc5a",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/c4/89/83/c48983a4-0c17-af81-1902-0bc8bfd78a12/AppIcon-0-0-1x_U007epad-0-1-85-220.png/512x512bb.png",
    ground: "#000000",
    app: 6446202561,
  },
  {
    name: "SoundCloud",
    banner: {
      src: "https://play-lh.googleusercontent.com/XajnlQKHRQGx-87RjPlLRYv4ivGXv87godMkbZigf5vlqQ8lvf8fm0gFDyF6Jz4S8rjY4ueboKMNGWK3pHKVlA=w1600",
      y: 50,
      ground: "#ff5500",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/2b/5e/00/2b5e007f-3651-939c-6b10-19cb6a0f0a14/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/512x512bb.png",
    ground: "#ff5500",
    app: 336353151,
  },
  {
    name: "Apple Podcasts",
    banner: {
      src: "https://www.apple.com/v/apple-podcasts/h/images/meta/apple-podcasts__48dqecti5oi2_og.png?202611090849",
      y: 50,
      ground: "#b73ceb",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/5c/81/5a/5c815a55-9527-cd1d-447e-0ae63055a66b/podcastsCalistoga-0-0-1x_U007epad-0-1-0-85-220.png/512x512bb.png",
    ground: "#ba7cdb",
    app: 525463029,
  },
  {
    name: "Odysee",
    banner: {
      src: "https://cdn.thumbs.odycdn.com/a0221766324b36b0835ad4f90e4d380c.webp",
      y: 62,
      ground: "#1f013b",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/a4/b7/f0/a4b7f06d-6c2c-bd50-551d-e9baa24e96ff/AppIcon-0-0-1x_U007epad-0-1-85-220.png/512x512bb.png",
    ground: "#fb6c9f",
    app: 1539444143,
  },
  {
    name: "PeerTube",
    banner: {
      src: "https://joinpeertube.org/img/card-opengraph.jpg",
      y: 35,
      ground: "#eee8e8",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/24/33/02/243302df-5c02-23d3-8f51-82803556192b/AppIcon-0-0-1x_U007emarketing-0-11-0-85-220.png/512x512bb.png",
    ground: "#e9dfdf",
    app: 6737834858,
  },
  {
    name: "Dailymotion",
    banner: {
      src: "https://play-lh.googleusercontent.com/HJca5cIF2WPU4oYr7xPv_IzGOu2U0lmNeq7U4naZURDFeDbElJ3xHYLq8kY_-itQRGIlj5KCc8y_SlIvb7bE7g=w1600",
      y: 55,
      ground: "#6142b7",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/a3/c6/ab/a3c6ab28-2c67-3c12-9642-7d40d22672fe/AppIcon-0-0-1x_U007epad-0-1-sRGB-85-220.png/512x512bb.png",
    ground: "#633084",
    app: 336978041,
  },
  {
    name: "Rumble",
    banner: {
      src: "https://play-lh.googleusercontent.com/8JzkYc2XVCMxKSL8nP4UnUzPsoCnNK6WAav6TAKISOgz3Q9kwSOiFhkHHlfEbgPVm5MqBWhrcL06oKYMPKLA2A=w1600",
      y: 40,
      ground: "#f3f4f8",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/d2/11/4e/d2114e86-d9d7-d3f5-62f9-d4a4c7a1e777/AppIcon-0-0-1x_U007emarketing-0-8-0-85-220.png/512x512bb.png",
    ground: "#ffffff",
    app: 1518427877,
  },
  {
    name: "MANGA Plus",
    also: ["mangaplusbyshueisha"],
    banner: {
      src: "https://play-lh.googleusercontent.com/uHsiERESTXWI3cFhl79kIOOYXkvXimCAd1lfyP8tTXAKlCEVZX00Oi6TlzlrtjV0y90Uuw0hDZnRE81kWjUk1A=w1600",
      y: 30,
      ground: "#231011",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple211/v4/b9/44/85/b9448569-873c-63b8-01ab-36babf3a53f5/AppIcon-0-0-1x_U007epad-0-1-0-85-220.png/512x512bb.png",
    ground: "#ffffff",
    app: 1442476536,
  },
  {
    name: "WEBTOON",
    also: ["webtoons", "webtoonscom", "linewebtoon"],
    banner: {
      src: "https://play-lh.googleusercontent.com/6KyLn8hNw0NOyJEuElnCzvSxcPS12M_0OPu7_UXoMLU62HOIbb7M220pG87kAZwKsHby10wXYPdtrenGTn-CI6E=w1600",
      y: 62,
      ground: "#142120",
    },
    ground: "#00dc64",
    app: 894546091,
  },
  {
    name: "Wuxiaworld",
    banner: {
      src: "https://play-lh.googleusercontent.com/PuwtZyAi1pMf57X1PyGtS2W8X4VXMA2cHVMjAPSNgzmnU7vNv_2dIJ0HYm5hYvbUIdNzB4YzunBck0ur39b0nno=w1600",
      y: 20,
      ground: "#d7c8cb",
    },
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/29/c2/d2/29c2d2b5-0f8b-78cc-ae4b-ff4edbc91d0b/Anniv12-0-0-1x_U007emarketing-0-8-0-85-220.png/512x512bb.png",
    ground: "#157b79",
    app: 1503356244,
  },
  {
    name: "Royal Road",
    logo: "https://is1-ssl.mzstatic.com/image/thumb/Purple221/v4/15/2e/fc/152efcce-72d0-6281-f4f9-94a29272d2ef/appicon-0-0-1x_U007emarketing-0-8-0-85-220.png/512x512bb.png",
    ground: "#000000",
    app: 6456945333,
  },
  {
    name: "Internet Archive",
    logo: "https://archive.org/offshoot_assets/apple-touch-icon.png",
    ground: "#222222",
  },
  {
    name: "Standard Ebooks",
    logo: "https://standardebooks.org/images/favicons/apple-touch-icon.png",
    ground: "#394450",
  },
  {
    name: "MangaDex",
    banner: {
      src: "https://og.mangadex.org/og-image/default",
      y: 50,
      ground: "#121318",
    },
    logo: "https://mangadex.org/pwa/icons/icon-180.png",
    ground: "#272b30",
  },
  {
    name: "MDBList",
    banner: {
      src: "https://mdblist.com/static/mdblist-social.png",
      y: 45,
      ground: "#000000",
    },
    logo: "https://mdblist.com/static/mdblist.png",
    ground: "#4284ca",
  },
];

/** What is known about the pictures some add-ons name themselves. */
const BACKGROUNDS: Record<string, Omit<Banner, "src">> = {
  "https://torrentio.strem.fun/images/background_v1.jpg": {
    y: 100,
    ground: "#a57d55",
  },
  "https://raw.githubusercontent.com/g0ldyy/comet/refs/heads/main/comet/assets/background.png": {
    y: 50,
    ground: "#19273e",
  },
  "https://i.imgur.com/ym4n96o.png": {
    y: 25,
    ground: "#332532",
    signed: true,
  },
  "https://images.pexels.com/photos/518543/pexels-photo-518543.jpeg?w=1600": {
    y: 40,
    ground: "#3c3635",
  },
};
const GROUNDS: Record<string, string> = {
  "https://torrentio.strem.fun/images/logo_v1.png": "#1e1e1e",
  "https://raw.githubusercontent.com/g0ldyy/comet/refs/heads/main/comet/assets/icon.png": "#081827",
  "https://raw.githubusercontent.com/mhdzumair/MediaFusion/main/resources/images/mediafusion_logo.png":
    "#ffffff",
  "https://i.imgur.com/7N6XGoO.png": "#443443",
  "https://play-lh.googleusercontent.com/TBRwjS_qfJCSj1m7zZB93FnpJM5fSpMA_wUlFDLxWAb45T9RmwBvQd5cWR5viJJOhkI=w512":
    "#221f1f",
  "https://pbs.twimg.com/profile_images/479627852757733376/8v9zH7Yo_400x400.jpeg": "#ffffff",
  "https://raw.githubusercontent.com/Viren070/AIOStreams/refs/heads/main/packages/frontend/public/logo.png":
    "#24262d",
};

/** Some lists name Google's icon service, which would then hear about every site in the list. */
export function ownIcon(src: string | null | undefined): string | undefined {
  if (!src) return undefined;
  return /^(https?:)?\/\/([\w-]+\.)*(google\.com\/s2\/|gstatic\.com\/favicon)/i.test(src)
    ? undefined
    : src;
}

const plain = (name: string): string => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const byName = new Map<string, Brand>(
  BRANDS.flatMap((brand) =>
    [plain(brand.name), ...(brand.also ?? [])].map((name) => [name, brand] as const),
  ),
);

/** The service an add-on is about, by its whole name. "Twitch chat" is not Twitch. */
export const brandOf = (name: string): Brand | undefined => byName.get(plain(name));

export type AddonPictures = {
  banner?: Banner;
  /** In the order they are tried. */
  logos: string[];
  /** Known for some logos only; the page reads it from the picture for the others. */
  ground?: string;
  brand?: Brand;
};

const signed = (banner: Banner | undefined) => banner && { ...banner, signed: true };

/** An add-on's own pictures come first, then those of the service it is about. */
export function picturesOf({
  name,
  background,
  logo: named,
}: {
  name: string;
  /** What a Stremio add-on names as its own wide picture. */
  background?: string | null;
  logo?: string | null;
}): AddonPictures {
  const brand = brandOf(name);
  const logo = ownIcon(named);
  const own = background && /^https?:\/\//i.test(background) ? background : undefined;
  return {
    banner: own
      ? { ...(BACKGROUNDS[own] ?? { y: 50, ground: "" }), src: own }
      : signed(brand?.banner),
    logos: [...new Set([brand?.logo, logo].filter((one): one is string => !!one))],
    ground: brand?.logo ? brand.ground : logo ? GROUNDS[logo] : undefined,
    brand,
  };
}
