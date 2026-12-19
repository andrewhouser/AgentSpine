// The Settings screens: the two radio switches, the Wi-Fi network, and brightness.
// What is saved here is read by every firmware on the board when it starts (settings.c),
// so a change takes effect the next time an app is opened.
#include "ui.h"
#include "config.h"
#include "display.h"
#include "wifi.h"
#include <stdio.h>
#include <string.h>

#define SHOWN 8     // networks listed; the strongest ones

static lv_obj_t *s_scr, *s_wifi_sw, *s_bt_sw, *s_net_name, *s_slider;
static lv_obj_t *s_net_scr, *s_net_status, *s_net_list;
static lv_obj_t *s_pass_scr, *s_pass_status, *s_pass_ta;
static wifi_net_t s_nets[SHOWN];
static char s_ssid[33], s_pass[65];
static wifi_state_t s_seen;
static uint32_t s_join_started;

static void settings_open(lv_event_t *e) { settings_show(); }

// ---- Joining

static void join(const char *password) {
    strlcpy(s_pass, password, sizeof s_pass);
    lv_label_set_text_fmt(lv_screen_active() == s_pass_scr ? s_pass_status : s_net_status, "Joining %s...", s_ssid);
    s_join_started = lv_tick_get();
    wifi_join(s_ssid, s_pass);
    s_seen = WIFI_JOINING;
}

static void joined(void) {
    // Only a network that was actually joined is saved, so a mistyped password never is.
    strlcpy(g_settings.ssid, s_ssid, sizeof g_settings.ssid);
    strlcpy(g_settings.password, s_pass, sizeof g_settings.password);
    g_settings.wifi_on = true;
    settings_write(&g_settings);
    wifi_off();
    settings_show();
}

static void failed(void) {
    if (lv_screen_active() == s_pass_scr) lv_label_set_text(s_pass_status, "Could not join. Check the password.");
    else lv_label_set_text_fmt(s_net_status, "Could not join %s", s_ssid);
}

// ---- Password

static void on_password(lv_event_t *e) {
    if (wifi_state() != WIFI_JOINING) join(lv_textarea_get_text(s_pass_ta));
}

static void network_open(lv_event_t *e);

static void password_show(void) {
    if (!s_pass_scr) {
        s_pass_scr = ui_screen();
        ui_back(s_pass_scr, 18, network_open);
        s_pass_status = ui_text(s_pass_scr, &lv_font_montserrat_14, C_DIM, "");
        lv_obj_set_width(s_pass_status, 250);
        lv_label_set_long_mode(s_pass_status, LV_LABEL_LONG_DOT);
        lv_obj_align(s_pass_status, LV_ALIGN_TOP_MID, 0, 76);
        // Shown as typed, not as dots: the keys are 3 mm wide and mistakes need to be seen.
        s_pass_ta = lv_textarea_create(s_pass_scr);
        lv_textarea_set_one_line(s_pass_ta, true);
        lv_textarea_set_max_length(s_pass_ta, sizeof s_pass - 1);
        lv_textarea_set_placeholder_text(s_pass_ta, "Password");
        lv_obj_set_width(s_pass_ta, 250);
        lv_obj_align(s_pass_ta, LV_ALIGN_TOP_MID, 0, 100);
        // 320 by 190 from 160 down is the largest keyboard whose corners stay on the round panel.
        lv_obj_t *kb = lv_keyboard_create(s_pass_scr);
        lv_obj_set_size(kb, 320, 190);
        lv_obj_align(kb, LV_ALIGN_TOP_MID, 0, 160);
        lv_keyboard_set_popovers(kb, true);
        lv_keyboard_set_textarea(kb, s_pass_ta);
        lv_obj_add_event_cb(kb, on_password, LV_EVENT_READY, NULL);
        lv_obj_add_event_cb(kb, network_open, LV_EVENT_CANCEL, NULL);
    }
    lv_textarea_set_text(s_pass_ta, "");
    lv_label_set_text_fmt(s_pass_status, "Password for %s", s_ssid);
    lv_screen_load(s_pass_scr);
}

// ---- Networks in range

static void on_network(lv_event_t *e) {
    if (wifi_state() == WIFI_JOINING) return;
    const wifi_net_t *n = &s_nets[(intptr_t)lv_obj_get_user_data(lv_event_get_current_target(e))];
    strlcpy(s_ssid, n->ssid, sizeof s_ssid);
    if (n->open) join("");
    else password_show();
}

static void list_networks(void) {
    int count = wifi_found(s_nets, SHOWN);
    lv_obj_clean(s_net_list);
    lv_label_set_text(s_net_status, count ? "Choose a network" : "No networks found");
    for (intptr_t i = 0; i < count; i++) {
        lv_obj_t *b = ui_button(s_net_list, s_nets[i].ssid, 290, on_network);
        lv_obj_set_user_data(b, (void *)i);
        lv_obj_t *l = lv_obj_get_child(b, 0);
        lv_obj_set_width(l, 250);
        lv_label_set_long_mode(l, LV_LABEL_LONG_DOT);
    }
}

static void network_open(lv_event_t *e) {
    if (!s_net_scr) {
        s_net_scr = ui_screen();
        ui_back(s_net_scr, 24, settings_open);
        s_net_status = ui_text(s_net_scr, &lv_font_montserrat_16, C_DIM, "");
        lv_obj_set_width(s_net_status, 270);
        lv_label_set_long_mode(s_net_status, LV_LABEL_LONG_DOT);
        lv_obj_align(s_net_status, LV_ALIGN_TOP_MID, 0, 92);
        s_net_list = lv_obj_create(s_net_scr);
        lv_obj_remove_style_all(s_net_list);
        lv_obj_set_size(s_net_list, 290, 240);
        lv_obj_align(s_net_list, LV_ALIGN_TOP_MID, 0, 126);
        lv_obj_set_flex_flow(s_net_list, LV_FLEX_FLOW_COLUMN);
        lv_obj_set_style_pad_row(s_net_list, 8, 0);
        lv_obj_set_scroll_dir(s_net_list, LV_DIR_VER);
    }
    lv_obj_clean(s_net_list);
    lv_label_set_text(s_net_status, "Looking for networks...");
    lv_screen_load(s_net_scr);
    wifi_scan();
    s_seen = WIFI_SCANNING;
}

// The Wi-Fi work reports from another task by changing wifi_state(); this notices.
static void poll(lv_timer_t *t) {
    lv_obj_t *scr = lv_screen_active();
    if (scr != s_net_scr && scr != s_pass_scr) {
        // Left by BOOT or a back button: the radio is only for these two screens.
        if (wifi_is_on()) wifi_off();
        return;
    }
    wifi_state_t now = wifi_state();
    if (now == WIFI_JOINING && lv_tick_elaps(s_join_started) > JOIN_WAIT_MS) {
        wifi_off();
        s_seen = WIFI_IDLE;
        failed();
        return;
    }
    if (now == s_seen) return;
    s_seen = now;
    if (now == WIFI_FOUND) list_networks();
    else if (now == WIFI_JOINED) joined();
    else if (now == WIFI_FAILED && scr == s_net_scr && !s_ssid[0]) lv_label_set_text(s_net_status, "Wi-Fi did not start");
    else if (now == WIFI_FAILED) failed();
}

// ---- Settings

static void on_switch(lv_event_t *e) {
    g_settings.wifi_on = lv_obj_has_state(s_wifi_sw, LV_STATE_CHECKED);
    g_settings.bluetooth_on = lv_obj_has_state(s_bt_sw, LV_STATE_CHECKED);
    settings_write(&g_settings);
}

static void on_slide(lv_event_t *e) {
    g_settings.brightness = lv_slider_get_value(s_slider);
    display_brightness(g_settings.brightness);
    // Saved when the finger lifts, not at every step: flash wears with each write.
    if (lv_event_get_code(e) == LV_EVENT_RELEASED) settings_write(&g_settings);
}

static lv_obj_t *row(lv_obj_t *parent, const char *label) {
    lv_obj_t *r = lv_obj_create(parent);
    lv_obj_remove_style_all(r);
    lv_obj_set_size(r, 300, 56);
    lv_obj_set_style_radius(r, 28, 0);
    lv_obj_set_style_bg_color(r, lv_color_hex(C_PANEL), 0);
    lv_obj_set_style_bg_opa(r, LV_OPA_COVER, 0);
    lv_obj_set_scrollable(r, false);
    lv_obj_align(ui_text(r, &lv_font_montserrat_20, C_TEXT, label), LV_ALIGN_LEFT_MID, 22, 0);
    return r;
}

static lv_obj_t *toggle(lv_obj_t *parent, const char *label) {
    lv_obj_t *sw = lv_switch_create(row(parent, label));
    lv_obj_set_size(sw, 64, 34);
    lv_obj_align(sw, LV_ALIGN_RIGHT_MID, -14, 0);
    lv_obj_add_event_cb(sw, on_switch, LV_EVENT_VALUE_CHANGED, NULL);
    return sw;
}

static void build(void) {
    s_scr = ui_screen();
    ui_back(s_scr, 24, NULL);
    // Four rows of 56 with 10 between, 300 wide: the corners stay 213 from the middle.
    lv_obj_t *column = lv_obj_create(s_scr);
    lv_obj_remove_style_all(column);
    lv_obj_set_size(column, 300, LV_SIZE_CONTENT);
    lv_obj_set_flex_flow(column, LV_FLEX_FLOW_COLUMN);
    lv_obj_set_style_pad_row(column, 10, 0);
    lv_obj_align(column, LV_ALIGN_CENTER, 0, 25);

    s_wifi_sw = toggle(column, "Wi-Fi");
    lv_obj_t *net = row(column, "Network");
    lv_obj_set_clickable(net, true);
    lv_obj_set_style_bg_color(net, lv_color_hex(0x3a3a3c), LV_STATE_PRESSED);
    lv_obj_add_event_cb(net, network_open, LV_EVENT_CLICKED, NULL);
    s_net_name = ui_text(net, &lv_font_montserrat_16, C_DIM, "");
    lv_obj_set_width(s_net_name, 150);
    lv_obj_set_style_text_align(s_net_name, LV_TEXT_ALIGN_RIGHT, 0);
    lv_label_set_long_mode(s_net_name, LV_LABEL_LONG_DOT);
    lv_obj_align(s_net_name, LV_ALIGN_RIGHT_MID, -22, 0);
    s_bt_sw = toggle(column, "Bluetooth");
    s_slider = lv_slider_create(row(column, "Brightness"));
    lv_slider_set_range(s_slider, SETTINGS_DIMMEST, 100);
    lv_obj_set_size(s_slider, 116, 12);
    lv_obj_align(s_slider, LV_ALIGN_RIGHT_MID, -26, 0);
    lv_obj_add_event_cb(s_slider, on_slide, LV_EVENT_VALUE_CHANGED, NULL);
    lv_obj_add_event_cb(s_slider, on_slide, LV_EVENT_RELEASED, NULL);

    lv_timer_create(poll, 200, NULL);
}

void settings_show(void) {
    if (!s_scr) build();
    lv_obj_set_state(s_wifi_sw, LV_STATE_CHECKED, g_settings.wifi_on);
    lv_obj_set_state(s_bt_sw, LV_STATE_CHECKED, g_settings.bluetooth_on);
    lv_slider_set_value(s_slider, g_settings.brightness, LV_ANIM_OFF);
    ui_set(s_net_name, g_settings.ssid[0] ? g_settings.ssid : "None");
    s_ssid[0] = 0;
    lv_screen_load(s_scr);
}
