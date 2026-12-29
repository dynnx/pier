import { useRef, useState } from "react";
import { ChevronDown, Plus } from "lucide-react";
import { Button, MenuItem, MenuSeparator, Popover } from "@/components/studio";
import { useT } from "@/lib/i18n";
import { MAX_CHANNELS } from "@/lib/own-channels/schedule";
import { useOwnChannels } from "@/lib/own-channels/store";
import { OwnChannelEditor } from "./own-channel-editor";
import { openOwnPage } from "./own-page";
import { useShownOwn } from "./use-own-guide";

/** Makes a channel, and once there is one also leads to the pages of those there are. */
export function OwnChannelsButton() {
  const t = useT();
  const shown = useShownOwn();
  const full = useOwnChannels().length >= MAX_CHANNELS;
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [making, setMaking] = useState(false);
  const some = shown.length > 0 || full;
  return (
    <>
      <Button
        ref={anchor}
        size="sm"
        variant="secondary"
        className="shrink-0"
        icon={some ? undefined : <Plus size={14} aria-hidden />}
        iconEnd={some ? <ChevronDown size={14} aria-hidden /> : undefined}
        aria-haspopup={some ? "menu" : "dialog"}
        aria-expanded={some ? open : undefined}
        onClick={() => (some ? setOpen((was) => !was) : setMaking(true))}
      >
        {some ? t("My channels") : t("New channel")}
      </Button>
      <Popover anchorRef={anchor} open={open} onClose={() => setOpen(false)} width={260}>
        {shown.map((channel) => (
          <MenuItem
            key={channel.id}
            label={<span dir="auto">{channel.name}</span>}
            onSelect={() => {
              setOpen(false);
              openOwnPage(channel.id);
            }}
          />
        ))}
        {shown.length > 0 && <MenuSeparator />}
        {full ? (
          <p className="px-3 py-2 text-[12.5px] leading-5 text-ink-subtle">
            {t("You can have up to {n} channels.", { n: MAX_CHANNELS })}
          </p>
        ) : (
          <MenuItem
            icon={<Plus size={14} aria-hidden />}
            label={t("New channel")}
            onSelect={() => {
              setOpen(false);
              setMaking(true);
            }}
          />
        )}
      </Popover>
      {making && (
        <OwnChannelEditor
          channel={null}
          onClose={() => setMaking(false)}
          onSaved={(id) => openOwnPage(id)}
        />
      )}
    </>
  );
}
