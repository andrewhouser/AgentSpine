// One round screen: a ring whose colour is the state, a word for the state, and a few lines of
// text (what was heard, then what was answered). The whole face is the button.
//
// Black background on purpose: on AMOLED a black pixel is off, so the idle screen costs almost
// nothing. The ring colours are the dark-theme tokens from web/src (accent #8fc7a6).
#include "ui.h"

#include "bsp/esp32_s3_touch_amoled_1_75.h"
#include <stdlib.h>
#include <string.h>

static lv_obj_t *s_ring, *s_title, *s_text;
static void (*s_on_tap)(void);

static const struct {
    uint32_t color;
    const char *title;
} STATES[] = {
    [UI_STARTING] = {0x5c6b63, "Starting"},
    [UI_IDLE] = {0x2c5d45, "Tap to talk"},
    [UI_LISTENING] = {0x8fc7a6, "Listening"},
    [UI_THINKING] = {0xd9b36c, "Thinking"},
    [UI_SPEAKING] = {0x8fc7a6, "Speaking"},
    [UI_PROBLEM] = {0xd98a7a, "Problem"},
};

/**
 * The built-in Montserrat fonts cover ASCII only, and model prose is full of curly quotes,
 * dashes and ellipses, which would each draw as an empty box. Map the common ones and drop
 * the rest (emoji, accents) rather than show boxes. The spoken reply is unaffected.
 */
static char *to_ascii(const char *in)
{
    size_t n = strlen(in);
    char *out = malloc(n * 3 + 1), *o = out;
    if (!out) return NULL;
    for (const unsigned char *p = (const unsigned char *)in; *p;) {
        if (*p < 0x80) {
            *o++ = (char)*p++;
            continue;
        }
        if (p[0] == 0xE2 && p[1] == 0x80 && p[2]) {
            unsigned char c = p[2];
            if (c == 0x98 || c == 0x99) *o++ = '\'';
            else if (c == 0x9C || c == 0x9D) *o++ = '"';
            else if (c == 0x93 || c == 0x94) *o++ = '-';
            else if (c == 0xA6) { memcpy(o, "...", 3); o += 3; }
            else if (c == 0xA2) *o++ = '-';
            p += 3;
            continue;
        }
        // Skip one whole UTF-8 sequence.
        p++;
        while ((*p & 0xC0) == 0x80) p++;
    }
    *o = 0;
    return out;
}

static void on_click(lv_event_t *e)
{
    (void)e;
    if (s_on_tap) s_on_tap();
}

void ui_init(void (*on_tap)(void))
{
    s_on_tap = on_tap;
    bsp_display_start();
    bsp_display_lock(0);

    lv_obj_t *scr = lv_screen_active();
    lv_obj_set_style_bg_color(scr, lv_color_black(), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
    lv_obj_remove_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
    lv_obj_add_event_cb(scr, on_click, LV_EVENT_CLICKED, NULL);

    s_ring = lv_obj_create(scr);
    lv_obj_set_size(s_ring, BSP_LCD_H_RES - 8, BSP_LCD_V_RES - 8);
    lv_obj_center(s_ring);
    lv_obj_set_style_radius(s_ring, LV_RADIUS_CIRCLE, 0);
    lv_obj_set_style_bg_opa(s_ring, LV_OPA_TRANSP, 0);
    lv_obj_set_style_border_width(s_ring, 8, 0);
    // The ring must not swallow the tap meant for the screen under it.
    lv_obj_remove_flag(s_ring, LV_OBJ_FLAG_CLICKABLE | LV_OBJ_FLAG_SCROLLABLE);

    s_title = lv_label_create(scr);
    lv_obj_set_style_text_color(s_title, lv_color_white(), 0);
#if LV_FONT_MONTSERRAT_28
    lv_obj_set_style_text_font(s_title, &lv_font_montserrat_28, 0);
#endif
    lv_obj_align(s_title, LV_ALIGN_TOP_MID, 0, 86);

    // 320 wide and 200 tall sits inside the circle with room to spare at the corners; text
    // that does not fit ends in dots rather than running off the round edge.
    s_text = lv_label_create(scr);
    lv_obj_set_size(s_text, 320, 200);
    lv_label_set_long_mode(s_text, LV_LABEL_LONG_DOT);
    lv_obj_set_style_text_align(s_text, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_set_style_text_color(s_text, lv_color_hex(0xb8c4bd), 0);
#if LV_FONT_MONTSERRAT_20
    lv_obj_set_style_text_font(s_text, &lv_font_montserrat_20, 0);
#endif
    lv_obj_align(s_text, LV_ALIGN_TOP_MID, 0, 140);
    lv_label_set_text(s_text, "");

    bsp_display_unlock();
    ui_show(UI_STARTING, NULL);
}

void ui_show(ui_state_t state, const char *text)
{
    char *plain = text ? to_ascii(text) : NULL;
    bsp_display_lock(0);
    lv_obj_set_style_border_color(s_ring, lv_color_hex(STATES[state].color), 0);
    lv_label_set_text(s_title, STATES[state].title);
    lv_label_set_text(s_text, plain ? plain : "");
    bsp_display_unlock();
    free(plain);
}

void ui_brightness(int percent)
{
    bsp_display_brightness_set(percent);
}
