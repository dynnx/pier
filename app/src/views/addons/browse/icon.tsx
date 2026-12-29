import { useState } from "react";
import { ownIcon } from "@/lib/addons-store/brand-pictures";
import { markOf } from "@/lib/addons-store/browse";

/** The add-on's own picture, or a drawn mark when it has none or it doesn't load. */
export function AddonIcon({ name, src: named }: { name: string; src?: string | null }) {
  const src = ownIcon(named);
  const [failed, setFailed] = useState<string | null>(null);
  const mark = src && failed !== src ? null : markOf(name);
  return (
    <span className="ab-icon" data-mark={mark?.name}>
      {mark ? (
        <svg
          viewBox="0 0 48 48"
          aria-hidden
          style={{ background: mark.ground, color: mark.ink }}
          dangerouslySetInnerHTML={{ __html: mark.shape }}
        />
      ) : (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onError={() => setFailed(src!)}
        />
      )}
    </span>
  );
}
