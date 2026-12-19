// The home screen: the time in the middle, and a ring of round tiles around it, one for
// each firmware installed in an app slot and one for each screen built into the launcher.
#include "ui.h"
#include "clock.h"
#include "config.h"
#include <math.h>
#include <stdio.h>
#include <string.h>
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_partition.h"
#include "esp_system.h"

#define SLOTS     3
#define TILES     (SLOTS + 3)
// Six tiles of 130 on a ring of 155 sit 155 apart and reach 220 from the middle, inside
// the 233 the round panel shows.
#define TILE_SIZE 130
#define RING      155

static const char *TAG = "launcher";

// Friendly names for the firmwares this launcher knows. Anything else is listed under
// the project name it was built with.
static const struct { const char *project, *name; } KNOWN[] = {
    {"sweep_device", "Sweep"},
    {"agentspine_device", "AgentSpine"},
};

static struct {
    const esp_partition_t *part;    // NULL for a screen built into the launcher
    void (*show)(void);
    char name[32];
} s_tiles[TILES];
static int s_count;
static lv_obj_t *s_scr, *s_time, *s_note;
static const esp_partition_t *s_chosen;

static void find_apps(void) {
    for (int i = 0; i < SLOTS; i++) {
        const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_APP_OTA_MIN + i, NULL);
        esp_app_desc_t desc;
        // An empty or half-written slot has no readable description and gets no tile.
        if (!p || esp_ota_get_partition_description(p, &desc) != ESP_OK) continue;
        s_tiles[s_count].part = p;
        snprintf(s_tiles[s_count].name, sizeof s_tiles[0].name, "%s", desc.project_name);
        for (size_t k = 0; k < sizeof KNOWN / sizeof *KNOWN; k++)
            if (!strcmp(desc.project_name, KNOWN[k].project)) snprintf(s_tiles[s_count].name, sizeof s_tiles[0].name, "%s", KNOWN[k].name);
        ESP_LOGI(TAG, "slot %s: %s (%s)", p->label, s_tiles[s_count].name, desc.version);
        s_count++;
    }
    if (!s_count) ESP_LOGW(TAG, "no apps installed");
    s_tiles[s_count].show = clock_show;
    strcpy(s_tiles[s_count++].name, "Clock");
    s_tiles[s_count].show = stopwatch_show;
    strcpy(s_tiles[s_count++].name, "Stopwatch");
    s_tiles[s_count].show = settings_show;
    strcpy(s_tiles[s_count++].name, "Settings");
}

static void start_chosen(lv_timer_t *t) {
    // This checks the image before committing to it, so a damaged slot fails here, with
    // the launcher still on screen, and not as a board that will not start.
    esp_err_t err = esp_ota_set_boot_partition(s_chosen);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "%s will not start: %s", s_chosen->label, esp_err_to_name(err));
        lv_label_set_text(s_note, "That app is damaged. Install it again.");
        s_chosen = NULL;
        return;
    }
    esp_restart();
}

static void on_tile(lv_event_t *e) {
    if (s_chosen) return;       // a second tap while the first is starting
    int i = (int)(intptr_t)lv_event_get_user_data(e);
    if (!s_tiles[i].part) { s_tiles[i].show(); return; }
    s_chosen = s_tiles[i].part;
    lv_label_set_text_fmt(s_note, "Starting %s...", s_tiles[i].name);
    lv_timer_set_repeat_count(lv_timer_create(start_chosen, LAUNCH_DELAY_MS, NULL), 1);
}

static void on_time(lv_event_t *e) { clock_show(); }

static void tick(lv_timer_t *t) {
    if (lv_screen_active() != s_scr) return;
    char buf[16];
    // A guessed time is worse than none: it looks right and is not.
    if (clock_is_set()) clock_text(buf, sizeof buf);
    else snprintf(buf, sizeof buf, "Set time");
    ui_set(s_time, buf);
}

static void build(void) {
    find_apps();
    s_scr = ui_screen();
    for (intptr_t i = 0; i < s_count; i++) {
        // Evenly round the ring, the first at the top.
        float a = 6.2831853f * i / s_count - 1.5707963f;
        lv_obj_t *tile = lv_obj_create(s_scr);
        lv_obj_remove_style_all(tile);
        lv_obj_set_size(tile, TILE_SIZE, TILE_SIZE);
        lv_obj_set_pos(tile, LCD_RES / 2 + (int)(cosf(a) * RING) - TILE_SIZE / 2, LCD_RES / 2 + (int)(sinf(a) * RING) - TILE_SIZE / 2);
        lv_obj_set_style_radius(tile, LV_RADIUS_CIRCLE, 0);
        lv_obj_set_style_bg_color(tile, lv_color_hex(C_PANEL), 0);
        lv_obj_set_style_bg_color(tile, lv_color_hex(0x3a3a3c), LV_STATE_PRESSED);
        lv_obj_set_style_bg_opa(tile, LV_OPA_COVER, 0);
        // Installed apps get a green rim, so they read apart from the built-in screens.
        if (s_tiles[i].part) {
            lv_obj_set_style_border_width(tile, 3, 0);
            lv_obj_set_style_border_color(tile, lv_color_hex(C_ACCENT), 0);
        }
        lv_obj_set_clickable(tile, true);
        lv_obj_set_scrollable(tile, false);
        lv_obj_add_event_cb(tile, on_tile, LV_EVENT_CLICKED, (void *)i);
        lv_obj_center(ui_text(tile, &lv_font_montserrat_16, C_TEXT, s_tiles[i].name));
    }

    s_time = ui_text(s_scr, &lv_font_montserrat_28, C_TEXT, "");
    lv_obj_align(s_time, LV_ALIGN_CENTER, 0, -22);
    lv_obj_set_ext_click_area(s_time, 24);
    lv_obj_set_clickable(s_time, true);
    lv_obj_add_event_cb(s_time, on_time, LV_EVENT_CLICKED, NULL);

    // Say so when the last app did not exit on purpose.
    esp_reset_reason_t why = esp_reset_reason();
    bool crashed = why == ESP_RST_PANIC || why == ESP_RST_INT_WDT || why == ESP_RST_TASK_WDT || why == ESP_RST_WDT;
    s_note = ui_text(s_scr, &lv_font_montserrat_14, crashed ? C_WARN : C_DIM,
                     crashed ? "The last app stopped unexpectedly" : "Hold BOOT in an app to return");
    lv_obj_set_width(s_note, 150);
    lv_obj_align(s_note, LV_ALIGN_CENTER, 0, 24);

    lv_timer_create(tick, 1000, NULL);
}

void home_show(void) {
    if (!s_scr) build();
    if (lv_screen_active() == s_scr) return;
    lv_screen_load(s_scr);
    tick(NULL);
}
