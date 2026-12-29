import { useT } from "@/lib/i18n";

/** Who Pier belongs to and what it does not do, in Settings and on the phone page. */
export function LegalText({ className }: { className: string }) {
  const t = useT();
  const trademarkNames =
    '"Stremio", "Cinemeta", "OpenSubtitles", "Real-Debrid", "Premiumize", "AllDebrid", "TorBox", "DebridLink", "TMDB", "Trakt", "IMDb", "Netflix", "Disney+"';
  return (
    <>
      <p className={className}>
        {t("{app} is an independent, open-source desktop and web client.", { app: "Pier" })}{" "}
        <span className="font-semibold text-ink">
          {t(
            "It is not affiliated with, endorsed by, sponsored by, or in any way associated with {company}.",
            { company: "Stremio Ltd." },
          )}
        </span>{" "}
        {t(
          "It is not affiliated with the maker of {product}, or with any company, addon author, or trademark holder referenced inside the app.",
          { product: "Stremio" },
        )}{" "}
        {t(
          "{names}, and all other names, logos, and brand references are property of their respective owners and are used here only for compatibility and identification.",
          { names: trademarkNames },
        )}
      </p>
      <p className={className}>
        {t(
          "{app} itself does not host, distribute, or index any media. All streams come from third-party addons, debrid services, or your own {service} account that you configure yourself. You are responsible for what you choose to play and for complying with the laws of your jurisdiction.",
          { app: "Pier", service: "Stremio" },
        )}
      </p>
      <p className={className}>
        {t(
          "Pier is based on Harbor by HarborCommunity (MIT license). It is not the official Harbor.",
        )}
      </p>
    </>
  );
}
