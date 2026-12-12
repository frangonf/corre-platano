import "temporal-polyfill/global";
import { createCalendar, createViewMonthGrid } from "@schedule-x/calendar";
import { it, expect } from "vitest";
import { setLocale, getLocale } from "@/paraglide/runtime.js";
import { m } from "@/paraglide/messages.js";
import { monthLanguage } from "./month-language";

it.each(["en", "es", "gl"] as const)(
  "initializes the real month grid with %s copy",
  async (locale) => {
    const original = getLocale();
    try {
      await setLocale(locale, { reload: false });
      let today = "",
        events = "";
      const calendar = createCalendar({
        ...monthLanguage(),
        views: [createViewMonthGrid()],
        callbacks: {
          beforeRender: (app) => {
            today = app.translate("Today");
            events = app.translate("+ {{n}} events", { n: 3 });
          },
        },
      });
      expect(today).toBe(m.layout_nav_today());
      expect(events).toBe(m.v_cal_extra({ n: 3 }));
      calendar.destroy();
    } finally {
      await setLocale(original, { reload: false });
    }
  },
);
