import { useSettings } from "@/lib/settings";
import { sublingShown } from "./shown";

export function useSublingShown(): boolean {
  return sublingShown(useSettings().settings);
}
