import "@/lib/older-browsers";
import { storageReady } from "@/lib/first-look";

// The first script of the Google TV app, see start.ts.
void storageReady().then((ready) => {
  if (ready) void import("@/main-tv");
});
