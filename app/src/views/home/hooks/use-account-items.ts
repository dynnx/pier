import { useState } from "react";

const NONE: never[] = [];

/** A list that belongs to an account. With another account it is empty until that one has answered. */
export function useAccountItems<T>(account: string | null | undefined) {
  const [items, setItems] = useState<T[]>(NONE);
  const [of, setOf] = useState(account);
  if (of !== account) {
    setOf(account);
    setItems(NONE);
  }
  return [of === account ? items : NONE, setItems] as const;
}
