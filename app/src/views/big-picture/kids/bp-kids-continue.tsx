import type { Meta } from "@/lib/cinemeta";
import { useKidsContinue } from "@/views/kids/use-kids-continue";
import { BpCwRow } from "../bp-cw-row";

export function BpKidsContinue({ onSelect }: { onSelect: (meta: Meta) => void }) {
  return <BpCwRow items={useKidsContinue()} onSelect={onSelect} />;
}
