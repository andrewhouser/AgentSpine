#include "ui.h"
#include <string.h>

lv_obj_t *ui_screen(void) {
    lv_obj_t *s = lv_obj_create(NULL);
    lv_obj_remove_style_all(s);
    lv_obj_set_style_bg_color(s, lv_color_hex(0x000000), 0);
    lv_obj_set_style_bg_opa(s, LV_OPA_COVER, 0);
    lv_obj_set_scrollable(s, false);
    return s;
}

lv_obj_t *ui_text(lv_obj_t *parent, const lv_font_t *font, uint32_t color, const char *value) {
    lv_obj_t *l = lv_label_create(parent);
    lv_obj_set_style_text_font(l, font, 0);
    lv_obj_set_style_text_color(l, lv_color_hex(color), 0);
    lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
    lv_label_set_text(l, value);
    return l;
}

void ui_set(lv_obj_t *label, const char *value) {
    if (strcmp(lv_label_get_text(label), value)) lv_label_set_text(label, value);
}

lv_obj_t *ui_button(lv_obj_t *parent, const char *label, int width, lv_event_cb_t on_tap) {
    lv_obj_t *b = lv_obj_create(parent);
    lv_obj_remove_style_all(b);
    // 52 tall: a fingertip on a 1.75 inch screen covers about 60 pixels.
    lv_obj_set_size(b, width, 52);
    lv_obj_set_style_radius(b, 26, 0);
    lv_obj_set_style_bg_color(b, lv_color_hex(C_PANEL), 0);
    lv_obj_set_style_bg_color(b, lv_color_hex(0x3a3a3c), LV_STATE_PRESSED);
    lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0);
    lv_obj_set_clickable(b, true);
    lv_obj_set_scrollable(b, false);
    lv_obj_add_event_cb(b, on_tap, LV_EVENT_CLICKED, NULL);
    lv_obj_center(ui_text(b, &lv_font_montserrat_20, C_TEXT, label));
    return b;
}

static void on_back(lv_event_t *e) { home_show(); }

lv_obj_t *ui_back(lv_obj_t *screen, int y, lv_event_cb_t to) {
    lv_obj_t *b = ui_button(screen, LV_SYMBOL_LEFT, 52, to ? to : on_back);
    lv_obj_align(b, LV_ALIGN_TOP_MID, 0, y);
    return b;
}

// The widget is moved to the box around the line, so a moving line redraws only that
// box and not the whole screen (what took the Sweep radar from 12 to 32 frames a second).
#define PAD 6
void ui_line(lv_obj_t *line, lv_point_precise_t pts[2], int x0, int y0, int x1, int y1) {
    int left = LV_MIN(x0, x1) - PAD, top = LV_MIN(y0, y1) - PAD;
    pts[0] = (lv_point_precise_t){x0 - left, y0 - top};
    pts[1] = (lv_point_precise_t){x1 - left, y1 - top};
    lv_obj_set_pos(line, left, top);
    lv_line_set_points(line, pts, 2);
}
