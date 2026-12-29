import { useSyncExternalStore } from "react";
import { durableSetItem } from "@/lib/durable-store";
import { samePerson } from "./person-name";

// The drivers someone follows. Every feed has its own ids for them, so the name is what counts.

const KEY = "harbor.sports.drivers.v1";
const LIMIT = 60;
const subs = new Set<() => void>();
let raw: string | null = null;
let list: string[] = [];

export function parseDrivers(text: string | null): string[] {
  try {
    const value: unknown = JSON.parse(text ?? "[]");
    if (!Array.isArray(value)) return [];
    return value.filter((name): name is string => typeof name === "string" && !!name.trim()).slice(0, LIMIT);
  } catch {
    return [];
  }
}

export function readDrivers(): string[] {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    return list;
  }
  if (text !== raw) {
    raw = text;
    list = parseDrivers(text);
  }
  return list;
}

export const followsDriver = (drivers: readonly string[], name: string): boolean =>
  drivers.some((item) => samePerson(item, name));

export function toggleDriver(name: string): void {
  const drivers = readDrivers();
  const next = followsDriver(drivers, name)
    ? drivers.filter((item) => !samePerson(item, name))
    : [...drivers, name];
  durableSetItem(KEY, JSON.stringify(next));
  for (const notify of subs) notify();
}

export function useDrivers(): string[] {
  return useSyncExternalStore((notify) => {
    subs.add(notify);
    window.addEventListener("storage", notify);
    return () => {
      subs.delete(notify);
      window.removeEventListener("storage", notify);
    };
  }, readDrivers);
}
