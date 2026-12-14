import { onMounted, onUnmounted, ref } from 'vue';

/** Keep a viewport-fixed control above the visible AppLayout footer. */
export function useFooterAvoidance() {
  const footerOverlap = ref(0);
  let frame = 0;
  let footerResizeObserver: ResizeObserver | null = null;
  let scrollRoots: HTMLElement[] = [];

  function update() {
    frame = 0;
    const footer = document.querySelector<HTMLElement>('.app-footer');
    if (!footer) {
      footerOverlap.value = 0;
      return;
    }

    const bounds = footer.getBoundingClientRect();
    footerOverlap.value = bounds.height > 0
      ? Math.max(0, Math.ceil(window.innerHeight - bounds.top))
      : 0;
  }

  function scheduleUpdate() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  onMounted(() => {
    scrollRoots = Array.from(
      document.querySelectorAll<HTMLElement>('.page-content, .app-main'),
    );
    for (const root of scrollRoots) {
      root.addEventListener('scroll', scheduleUpdate, { passive: true });
    }
    window.addEventListener('resize', scheduleUpdate, { passive: true });

    const footer = document.querySelector<HTMLElement>('.app-footer');
    if (footer && typeof ResizeObserver !== 'undefined') {
      footerResizeObserver = new ResizeObserver(scheduleUpdate);
      footerResizeObserver.observe(footer);
    }
    scheduleUpdate();
  });

  onUnmounted(() => {
    for (const root of scrollRoots) {
      root.removeEventListener('scroll', scheduleUpdate);
    }
    window.removeEventListener('resize', scheduleUpdate);
    footerResizeObserver?.disconnect();
    if (frame) cancelAnimationFrame(frame);
  });

  return { footerOverlap };
}
