import { ref, onMounted, onBeforeUnmount, type Ref } from "vue";

/**
 * Reactive viewport helper to detect desktop view (default min-width 1024px matching Tailwind `lg`).
 */
export function useIsDesktop(minWidth = 1024): Ref<boolean> {
  const isDesktop = ref(
    typeof window !== "undefined"
      ? (window.matchMedia ? window.matchMedia(`(min-width: ${minWidth}px)`).matches : window.innerWidth >= minWidth)
      : true
  );

  let mql: MediaQueryList | null = null;
  const onChange = (e: MediaQueryListEvent) => {
    isDesktop.value = e.matches;
  };

  onMounted(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    mql = window.matchMedia(`(min-width: ${minWidth}px)`);
    isDesktop.value = mql.matches;
    mql.addEventListener("change", onChange);
  });

  onBeforeUnmount(() => {
    mql?.removeEventListener("change", onChange);
  });

  return isDesktop;
}
