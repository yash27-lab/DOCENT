import { useEffect, useRef } from "react";

export function closeMenu(menu: HTMLDetailsElement | null, focusSummary = false) {
  if (!menu?.open) return;
  menu.open = false;
  if (focusSummary) menu.querySelector<HTMLElement>("summary")?.focus();
}

export function useDismissableMenu() {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function handlePointer(event: PointerEvent) {
      const menu = ref.current;
      if (menu?.open && event.target instanceof Node && !menu.contains(event.target)) closeMenu(menu);
    }
    function handleEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || !ref.current?.open || event.defaultPrevented) return;
      event.preventDefault();
      closeMenu(ref.current, true);
    }
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);
  return ref;
}
