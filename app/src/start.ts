import { storageReady } from "@/lib/first-look";

// The first script of the desktop app. main.tsx and what it imports write as soon as they are loaded.
void storageReady().then((ready) => {
  if (ready) void import("@/main");
});
