/**
 * The one size of the big banner on Home, Movies, TV, Anime, Manga and Discover. They all take
 * their height and spacing from here, so the title, text, buttons, dots and first row sit at the
 * same height on each. Library has a lower one, see LIBRARY_BANNER.
 */
export const BANNER = {
  height: "h-[78vh] min-h-[640px]",
  /** The picture of a banner that has the first row in the same section. */
  art: "inset-x-0 top-0 h-[calc(78vh_+_var(--banner-above,0px))] min-h-[calc(640px_+_var(--banner-above,0px))]",
  /** For a banner that starts --banner-above higher than the page does. */
  heightAbove:
    "h-[calc(78vh_+_var(--banner-above,0px))] min-h-[calc(640px_+_var(--banner-above,0px))]",
  /** From the buttons to the end of the banner. */
  under: "pb-28",
  /** A line as high as the dots, so they stay put next to a pause button or a count. */
  dots: "absolute bottom-7 left-1/2 flex h-1.5 -translate-x-1/2 items-center",
  /** From the end of the banner to the first row's title. */
  firstRow: "pt-7",
  column: "flex max-w-[640px] flex-col gap-5",
  plate: "relative flex min-h-[120px] items-end",
  logo: "max-h-[140px] w-auto max-w-[min(520px,60vw)] object-contain object-left rtl:object-right",
  title: "line-clamp-2 text-[72px] font-medium leading-none tracking-tight",
  /** Room for tails like the one on y, and no more: beyond it a cut third line would show. */
  tails: "-mb-[0.07em] pb-[0.07em]",
  meta: "min-h-[19.5px] text-[13px] leading-[19.5px]",
  /** Always two lines high, so a short description does not move the title. */
  about: "line-clamp-2 min-h-[3.25em] max-w-[560px] text-[15.5px] leading-relaxed",
  buttons: "mt-2 flex h-12 items-center gap-3",
};

export type BannerSize = typeof BANNER;

/** Home with "Full hero banner" on: nearly the whole window, with the first row just in sight. */
export const FULL_HOME_BANNER: BannerSize = { ...BANNER, height: "h-[92vh] min-h-[720px]" };

/** Library's own size: lower, with smaller text, so the first row shows without scrolling. */
export const LIBRARY_BANNER: BannerSize = {
  ...BANNER,
  height: "h-[clamp(460px,64vh,700px)]",
  under: "pb-7",
  dots: "pointer-events-none absolute inset-x-0 bottom-1.5 flex justify-center",
  column: "max-w-[640px] flex-1",
  plate: "mt-4 flex h-[104px] items-end",
  logo: "max-h-[104px] w-auto max-w-[min(420px,60vw)] object-contain object-left",
  title: "line-clamp-2 max-w-[640px] text-[44px] font-semibold leading-[1.1] tracking-tight",
  tails: "",
  meta: "mt-4 text-[12.5px] leading-5 empty:hidden",
  about: "mt-2.5 line-clamp-2 max-w-[520px] text-[13.5px] leading-[1.45] empty:hidden",
  buttons: "mt-5 flex items-center gap-3",
};

/** Anime outside the Studio layout. */
export const PLAIN_ANIME_BANNER: BannerSize = {
  ...BANNER,
  art: "inset-0",
  heightAbove: "min-h-[520px] pt-24",
  under: "pb-10",
  firstRow: "",
  column: "flex max-w-[520px] flex-col gap-5",
  plate: "flex",
  logo: "max-h-[120px] w-auto max-w-[420px] object-contain object-left rtl:object-right",
  title: "text-[56px] font-medium leading-[0.98] tracking-tight",
  tails: "",
  meta: "text-[13px]",
  about: "line-clamp-3 text-[14.5px] leading-relaxed empty:hidden",
  buttons: "mt-1 flex items-center gap-3",
};

/** Manga outside the Studio layout. */
export const PLAIN_MANGA_BANNER: BannerSize = {
  ...BANNER,
  heightAbove: "min-h-[480px] pt-42",
  under: "pb-14",
  dots: "absolute bottom-6 start-20 flex",
  column: "flex max-w-[540px] flex-col gap-5",
  plate: "flex",
  title: "text-[48px] font-medium leading-[1.02] tracking-tight",
  meta: "text-[13.5px] empty:hidden",
  about: "line-clamp-3 max-w-lg text-[14.5px] leading-relaxed empty:hidden",
  buttons: "mt-1 flex items-center gap-3",
};
