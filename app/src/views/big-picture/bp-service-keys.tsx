import { useSettings } from "@/lib/settings";
import type { Settings } from "@/lib/settings/types";
import {
  readTheIntroDbKey,
  setTheIntroDbApiKey,
  theIntroDbKeyPatch,
} from "@/lib/skip-intro/theintrodb";
import { BpKeyPage } from "./bp-debrid";

/** Wyzie is asked only while it is switched on, and the TV has no other switch for it. */
export function wyzieKeyPatch(settings: Settings, key: string): Partial<Settings> {
  return {
    wyzieApiKey: key,
    subProvidersEnabled: { ...settings.subProvidersEnabled, wyzie: key !== "" },
  };
}

export function BpWyzieKey({ onBack }: { onBack: () => void }) {
  const { settings, update } = useSettings();
  return (
    <div className="flex min-h-full flex-col gap-[clamp(14px,2.2vh,28px)]">
      <BpKeyPage
        name="Wyzie"
        page="sub.wyzie.io/redeem"
        saved={settings.wyzieApiKey}
        onBack={onBack}
        onSave={(key) => {
          update(wyzieKeyPatch(settings, key));
          onBack();
        }}
      />
    </div>
  );
}

export function BpIntroDbKey({ onBack }: { onBack: () => void }) {
  const { settings, update } = useSettings();
  return (
    <div className="flex min-h-full flex-col gap-[clamp(14px,2.2vh,28px)]">
      <BpKeyPage
        name="TheIntroDB"
        page="theintrodb.org"
        saved={readTheIntroDbKey(settings)}
        onBack={onBack}
        onSave={(key) => {
          update(theIntroDbKeyPatch(key));
          setTheIntroDbApiKey(key);
          onBack();
        }}
      />
    </div>
  );
}
