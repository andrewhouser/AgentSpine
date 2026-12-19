// The clock: a face with hands, the time in digits, and a screen to set it.
#include "ui.h"
#include "clock.h"
#include "config.h"
#include <math.h>
#include <stdio.h>

#define MID (LCD_RES / 2)

static lv_obj_t *s_scr, *s_set_scr, *s_digital, *s_hands[3], *s_hours, *s_minutes;
static lv_point_precise_t s_pts[3][2], s_tick_pts[12][2];
static int s_shown = -1;

static lv_obj_t *line(lv_obj_t *parent, int width, uint32_t color) {
    lv_obj_t *l = lv_line_create(parent);
    lv_obj_set_style_line_width(l, width, 0);
    lv_obj_set_style_line_color(l, lv_color_hex(color), 0);
    lv_obj_set_style_line_rounded(l, true, 0);
    return l;
}

// `turns` is how far round the face, 0 at twelve.
static void hand(int i, float turns, int length) {
    float a = turns * 6.2831853f - 1.5707963f;
    ui_line(s_hands[i], s_pts[i], MID, MID, MID + (int)(cosf(a) * length), MID + (int)(sinf(a) * length));
}

static void tick(lv_timer_t *t) {
    if (lv_screen_active() != s_scr) return;
    struct tm tm;
    clock_now(&tm);
    int stamp = tm.tm_hour * 3600 + tm.tm_min * 60 + tm.tm_sec;
    if (stamp == s_shown) return;
    s_shown = stamp;
    hand(0, (tm.tm_hour % 12 + tm.tm_min / 60.0f) / 12, 100);
    hand(1, (tm.tm_min + tm.tm_sec / 60.0f) / 60, 155);
    hand(2, tm.tm_sec / 60.0f, 180);
    char buf[16];
    if (clock_is_set()) clock_text(buf, sizeof buf);
    else snprintf(buf, sizeof buf, "Not set");
    ui_set(s_digital, buf);
}

static void on_save(lv_event_t *e) {
    clock_set(lv_roller_get_selected(s_hours), lv_roller_get_selected(s_minutes));
    clock_show();
}

static lv_obj_t *roller(lv_obj_t *parent, const char *options, int width) {
    lv_obj_t *r = lv_roller_create(parent);
    lv_roller_set_options(r, options, LV_ROLLER_MODE_NORMAL);
    lv_roller_set_visible_row_count(r, 3);
    lv_obj_set_width(r, width);
    lv_obj_set_style_text_font(r, &lv_font_montserrat_20, 0);
    lv_obj_set_style_text_font(r, &lv_font_montserrat_28, LV_PART_SELECTED);
    lv_obj_set_style_bg_color(r, lv_color_hex(C_PANEL), 0);
    lv_obj_set_style_bg_color(r, lv_color_hex(0x1f7a37), LV_PART_SELECTED);
    lv_obj_set_style_border_width(r, 0, 0);
    return r;
}

static void on_set(lv_event_t *e) {
    if (!s_set_scr) {
        s_set_scr = ui_screen();
        static char hours[24 * 7], minutes[60 * 3];
        char *p = hours;
        for (int h = 0; h < 24; h++) p += sprintf(p, "%d %s%s", h % 12 ? h % 12 : 12, h < 12 ? "AM" : "PM", h < 23 ? "\n" : "");
        p = minutes;
        for (int m = 0; m < 60; m++) p += sprintf(p, "%02d%s", m, m < 59 ? "\n" : "");
        ui_back(s_set_scr, 34, NULL);
        s_hours = roller(s_set_scr, hours, 150);
        lv_obj_align(s_hours, LV_ALIGN_CENTER, -50, 0);
        s_minutes = roller(s_set_scr, minutes, 90);
        lv_obj_align(s_minutes, LV_ALIGN_CENTER, 82, 0);
        lv_obj_align(ui_button(s_set_scr, "Save", 130, on_save), LV_ALIGN_BOTTOM_MID, 0, -34);
    }
    struct tm tm;
    clock_now(&tm);
    lv_roller_set_selected(s_hours, tm.tm_hour, LV_ANIM_OFF);
    lv_roller_set_selected(s_minutes, tm.tm_min, LV_ANIM_OFF);
    lv_screen_load(s_set_scr);
}

static void build(void) {
    s_scr = ui_screen();
    for (int i = 0; i < 12; i++) {
        float a = i * 0.5235988f;
        // The quarter hours are longer and brighter.
        int inner = i % 3 ? 208 : 196;
        ui_line(line(s_scr, i % 3 ? 3 : 5, i % 3 ? C_DIM : C_TEXT), s_tick_pts[i],
                MID + (int)(cosf(a) * inner), MID + (int)(sinf(a) * inner), MID + (int)(cosf(a) * 224), MID + (int)(sinf(a) * 224));
    }
    // The buttons sit inside the ring of marks, under the hands.
    ui_back(s_scr, 62, NULL);
    s_digital = ui_text(s_scr, &lv_font_montserrat_20, C_DIM, "");
    lv_obj_align(s_digital, LV_ALIGN_CENTER, 0, 62);
    lv_obj_align(ui_button(s_scr, "Set", 100, on_set), LV_ALIGN_CENTER, 0, 122);
    s_hands[0] = line(s_scr, 8, C_TEXT);
    s_hands[1] = line(s_scr, 5, C_TEXT);
    s_hands[2] = line(s_scr, 2, C_ACCENT);
    lv_timer_create(tick, 100, NULL);
}

void clock_show(void) {
    if (!s_scr) build();
    lv_screen_load(s_scr);
    s_shown = -1;
    tick(NULL);
}
