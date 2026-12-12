#include "bm_ops_gen.h"
#include "../date_op.h"
#include "date/pattern.h"
#include "record/tree_record.h"

namespace bineye::bitsmixer {
namespace {
namespace spec = ops::date_calendar_parts;

class DateParts : public DateOp {
    void runDate(OpContext& ctx) override {
        const auto& source = ctx.input().rope();
        const auto value = date::wire(readText(source));
        const auto day = date::civil(value.day);
        const auto week = date::week(value.day);
        const auto weekday = date::weekday(value.day);
        const auto sec = value.nano / date::kSecond;

        record::TreeRecord tree(ctx.store(), source, ctx.limits.outputBudget);
        record::TreeBuilder out(tree);
        out.beginRoot(0, source.size());
        out.integer("year", day.year);
        out.integer("month", day.month);
        out.integer("day", day.day);
        out.integer("hour", sec / 3600);
        out.integer("minute", sec / 60 % 60);
        out.integer("second", sec % 60);
        out.integer("nanosecond", value.nano % date::kSecond);
        out.string("fraction", value.fraction);
        if (value.offset) {
            out.string("offset", date::offsetText(*value.offset));
            out.integer("offsetSeconds", *value.offset);
        } else {
            out.null("offset");
            out.null("offsetSeconds");
        }
        out.integer("weekday", weekday);
        out.string("weekdayName", date::weekdayName(weekday));
        out.integer("isoWeek", week.week);
        out.integer("isoWeekYear", week.year);
        out.integer("dayOfYear", value.day - date::civilDay(day.year, 1, 1) + 1);
        out.boolean("leapYear", date::leap(day.year));
        if (value.offset) {
            const auto seconds = date::unixSeconds(value);
            out.numberText("unixSeconds", seconds, seconds.find('.') == seconds.npos);
        } else {
            out.null("unixSeconds");
        }
        out.end();
        tree.finish(ctx.out(), out.item());
    }
};

} // namespace
} // namespace bineye::bitsmixer

BM_OP(date_calendar_parts, DateParts)
