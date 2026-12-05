import { useEffect, useRef, useState } from "react";

const KEYBOARD_THRESHOLD_PX = 100;

export type SoftwareKeyboardState = {
  visible: boolean;
  /**
   * Extra bottom offset (CSS px) a `position: fixed` element needs so it sits
   * on the keyboard when the visual viewport shrinks without resizing or
   * panning the layout viewport.
   */
  offset: number;
};

/**
 * Covered layout-viewport height in CSS px.
 *
 * `layoutHeight` is the tallest layout viewport seen without the keyboard.
 * A short page that cannot scroll is ignored by the threshold; pinch-zoom is
 * normalized back through the viewport scale.
 */
export function softwareKeyboardInset(
  layoutHeight: number,
  viewportHeight: number,
  viewportScale = 1,
): number {
  const coveredHeight = Math.max(
    0,
    layoutHeight - viewportHeight * viewportScale,
  );
  return coveredHeight >= KEYBOARD_THRESHOLD_PX ? coveredHeight : 0;
}

/**
 * Classify one viewport measurement.
 *
 * Fixed elements already track the keyboard when Android resizes the layout
 * viewport (native insets, legacy `adjustResize`) or pans the window
 * (`adjustPan`): in both cases the layout bottom edge coincides with the top
 * of the keyboard. Only a pure visual-viewport shrink needs an extra offset.
 */
export function softwareKeyboardState(
  layoutHeight: number,
  innerHeight: number,
  viewportHeight: number,
  viewportOffsetTop: number,
  viewportScale: number,
): SoftwareKeyboardState {
  const inset = softwareKeyboardInset(
    layoutHeight,
    viewportHeight,
    viewportScale,
  );
  if (inset === 0) return { visible: false, offset: 0 };
  const layoutResized = innerHeight < layoutHeight - 1;
  const windowPanned = viewportOffsetTop > 0;
  return { visible: true, offset: layoutResized || windowPanned ? 0 : inset };
}

export function useSoftwareKeyboard(): SoftwareKeyboardState {
  const layoutHeight = useRef(0);
  const [state, setState] = useState<SoftwareKeyboardState>({
    visible: false,
    offset: 0,
  });

  useEffect(() => {
    layoutHeight.current = window.innerHeight;
    const viewport = window.visualViewport;

    const measure = (): SoftwareKeyboardState => {
      layoutHeight.current = Math.max(layoutHeight.current, window.innerHeight);
      if (!viewport) return { visible: false, offset: 0 };
      return softwareKeyboardState(
        layoutHeight.current,
        window.innerHeight,
        viewport.height,
        viewport.offsetTop,
        viewport.scale,
      );
    };

    const update = () => {
      const next = measure();
      setState((current) =>
        current.visible === next.visible && current.offset === next.offset
          ? current
          : next,
      );
    };
    const resetForOrientation = () => {
      layoutHeight.current = window.innerHeight;
      update();
    };

    update();
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", resetForOrientation);
    viewport?.addEventListener("resize", update);
    viewport?.addEventListener("scroll", update);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", resetForOrientation);
      viewport?.removeEventListener("resize", update);
      viewport?.removeEventListener("scroll", update);
    };
  }, []);

  return state;
}
