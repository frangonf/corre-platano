import { describe, expect, it } from "vitest";

import {
  softwareKeyboardInset,
  softwareKeyboardState,
} from "./use-software-keyboard";

describe("software keyboard viewport", () => {
  it("ignores ordinary browser chrome viewport changes", () => {
    expect(softwareKeyboardInset(800, 800)).toBe(0);
    expect(softwareKeyboardInset(800, 750)).toBe(0);
  });

  it("returns the covered viewport height when the keyboard opens", () => {
    expect(softwareKeyboardInset(800, 500)).toBe(300);
    expect(softwareKeyboardInset(800, 500, 1.2)).toBe(200);
  });

  it("keeps a fixed bottom edge when the layout viewport resized", () => {
    expect(softwareKeyboardState(800, 500, 500, 0, 1)).toEqual({
      visible: true,
      offset: 0,
    });
  });

  it("keeps a fixed bottom edge when the window panned", () => {
    expect(softwareKeyboardState(800, 800, 500, 300, 1)).toEqual({
      visible: true,
      offset: 0,
    });
  });

  it("offsets a fixed element when only the visual viewport shrank", () => {
    expect(softwareKeyboardState(800, 800, 500, 0, 1)).toEqual({
      visible: true,
      offset: 300,
    });
  });

  it("reports a closed keyboard from an unchanged viewport", () => {
    expect(softwareKeyboardState(800, 800, 800, 0, 1)).toEqual({
      visible: false,
      offset: 0,
    });
  });
});
