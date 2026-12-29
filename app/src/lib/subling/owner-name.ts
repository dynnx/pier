import { useCloudState } from "@/lib/cloud/use-github-account";
import { useProfiles } from "@/lib/profiles";
import { sublingOwner } from "./owner";

/** Whose words go with the Pier account: their profile's name, or the account's once it is gone. */
export function useSublingOwnerName(): string {
  const { profiles } = useProfiles();
  const { user } = useCloudState();
  return profiles.find((profile) => profile.id === sublingOwner())?.name ?? user?.login ?? "";
}
