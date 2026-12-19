// Small pieces every launcher screen uses.
#pragma once
#include "lvgl.h"
#include "settings.h"

#define C_TEXT   0xf2f2f7
#define C_DIM    0x8e8e93
#define C_PANEL  0x1c1c1e
#define C_ACCENT 0x34c759
#define C_WARN   0xff9f0a

lv_obj_t *ui_screen(void);
lv_obj_t *ui_text(lv_obj_t *parent, const lv_font_t *font, uint32_t color, const char *value);
// Writes a label only when the text is new: a rewrite redraws it even when nothing changed.
void ui_set(lv_obj_t *label, const char *value);
lv_obj_t *ui_button(lv_obj_t *parent, const char *label, int width, lv_event_cb_t on_tap);
// A straight line between two screen points. `pts` must outlive the line.
// A round back button at the top of a screen, `y` pixels down. It runs `to`, or goes to
// the home screen when `to` is NULL.
lv_obj_t *ui_back(lv_obj_t *screen, int y, lv_event_cb_t to);
void ui_line(lv_obj_t *line, lv_point_precise_t pts[2], int x0, int y0, int x1, int y1);

void home_show(void);
void clock_show(void);
void stopwatch_show(void);
void settings_show(void);

// The saved settings, read once at start and written by the Settings screen.
extern settings_t g_settings;
