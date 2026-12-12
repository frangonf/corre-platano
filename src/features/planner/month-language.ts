import { m } from "@/paraglide/messages.js";
import { getLocale } from "@/paraglide/runtime.js";

// Schedule-X validates the regional tag and looks up copy by its unhyphenated form.
// Leave template slots for the calendar to fill after Paraglide chooses the language.
export function monthLanguage() {
  const locale = ({ en: "en-GB", es: "es-ES", gl: "gl-ES" } as const)[
    getLocale()
  ];
  const date = "{{date}}",
    n = "{{n}}";
  return {
    locale,
    translations: {
      [locale.replace("-", "")]: {
        Date: m.v_cal_date(),
        "MM/DD/YYYY": m.v_cal_format(),
        "Next month": m.v_cal_next(),
        "Previous month": m.v_cal_prev(),
        "Choose Date": m.v_cal_pick(),
        Today: m.layout_nav_today(),
        Month: m.planner_view_month(),
        Week: m.planner_view_week(),
        Day: m.v_cal_day(),
        List: m.v_cal_list(),
        View: m.v_cal_view(),
        "Select View": m.v_cal_select(),
        "+ {{n}} events": m.v_cal_extra({ n }),
        "+ 1 event": m.v_cal_one(),
        "No events": m.v_cal_none(),
        "Next period": m.v_cal_next(),
        "Previous period": m.v_cal_prev(),
        to: m.v_cal_to(),
        "Full day- and multiple day events": m.v_cal_multiple(),
        "Link to {{n}} more events on {{date}}": m.v_cal_events({ n, date }),
        "Link to 1 more event on {{date}}": m.v_cal_event({ date }),
        CW: m.v_cal_week({ week: "{{week}}" }),
      },
    },
  };
}
