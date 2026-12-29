import { getInstallFeatures } from "@/lib/features/install";

/** What Library's "Listen" can open here. Pier Server has no Music page; none at all means no Listen. */
export function listenKinds(audiobooks: boolean): Array<"music" | "audiobooks"> {
  return [
    ...(getInstallFeatures().music ? (["music"] as const) : []),
    ...(audiobooks ? (["audiobooks"] as const) : []),
  ];
}
