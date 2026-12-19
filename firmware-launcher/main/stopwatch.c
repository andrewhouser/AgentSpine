// A stopwatch. It keeps counting while another launcher screen is up, but not through
// starting an app: that restarts the board.
#include "ui.h"
#include <stdio.h>
#include "esp_timer.h"

static lv_obj_t *s_scr, *s_time, *s_go;
static int64_t s_started, s_banked;     // microseconds
static bool s_running;

static void show(void) {
    int64_t us = s_banked + (s_running ? esp_timer_get_time() - s_started : 0);
    int tenths = (int)(us / 100000), secs = tenths / 10;
    char buf[20];
    if (secs >= 3600) snprintf(buf, sizeof buf, "%d:%02d:%02d", secs / 3600, secs / 60 % 60, secs % 60);
    else snprintf(buf, sizeof buf, "%02d:%02d.%d", secs / 60, secs % 60, tenths % 10);
    ui_set(s_time, buf);
}

static void tick(lv_timer_t *t) {
    if (s_running && lv_screen_active() == s_scr) show();
}

static void label_go(void) {
    lv_obj_t *l = lv_obj_get_child(s_go, 0);
    lv_label_set_text(l, s_running ? "Stop" : "Start");
    lv_obj_set_style_text_color(l, lv_color_hex(s_running ? C_WARN : C_ACCENT), 0);
}

static void on_go(lv_event_t *e) {
    int64_t now = esp_timer_get_time();
    if (s_running) s_banked += now - s_started;
    else s_started = now;
    s_running = !s_running;
    label_go();
    show();
}

static void on_reset(lv_event_t *e) {
    s_running = false;
    s_banked = 0;
    label_go();
    show();
}

static void build(void) {
    s_scr = ui_screen();
    ui_back(s_scr, 44, NULL);
    // Left-aligned in a fixed place: the digits differ in width, and a centred label
    // would shake sideways every tenth of a second.
    s_time = ui_text(s_scr, &lv_font_montserrat_48, C_TEXT, "00:00.0");
    lv_obj_set_style_text_align(s_time, LV_TEXT_ALIGN_LEFT, 0);
    lv_obj_set_width(s_time, 260);
    lv_obj_set_pos(s_time, 128, 178);
    lv_obj_align(ui_button(s_scr, "Reset", 124, on_reset), LV_ALIGN_CENTER, -70, 92);
    s_go = ui_button(s_scr, "Start", 124, on_go);
    lv_obj_align(s_go, LV_ALIGN_CENTER, 70, 92);
    label_go();
    lv_timer_create(tick, 50, NULL);
}

void stopwatch_show(void) {
    if (!s_scr) build();
    lv_screen_load(s_scr);
    show();
}
