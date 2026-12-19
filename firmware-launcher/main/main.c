// The home screen of the board: the firmwares installed in its app slots, plus a clock
// and a stopwatch that are small enough to live in the launcher itself.
//
// The board has no operating system to install apps into, so each "app" is a complete
// firmware in its own flash slot (ota_0, ota_1, ota_2) and this launcher is the factory
// firmware. Tapping an app marks its slot as the one to start and restarts the board.
// Each app, as its first act, marks the launcher as the one to start next (launcher.c in
// each app), so any restart, crash included, comes back here. That makes a broken app
// unable to lock the board in a restart loop.
//
// Restarting, and not one merged firmware, is on purpose: the apps want the radio in
// incompatible ways (Sweep hops Wi-Fi channels listening; AgentSpine stays joined to a
// network), and a slot each keeps a crash in one from touching the others.
#include "clock.h"
#include "config.h"
#include "display.h"
#include "ui.h"
#include "driver/gpio.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "nvs_flash.h"

settings_t g_settings;
static bool s_dimmed;

// An AMOLED panel draws power per lit pixel, so an untouched screen dims.
static void dim(lv_timer_t *t) {
    bool idle = lv_display_get_inactive_time(NULL) > IDLE_DIM_MS;
    if (idle == s_dimmed) return;
    s_dimmed = idle;
    display_brightness(idle ? BRIGHT_IDLE : g_settings.brightness);
}

void app_main(void) {
    // Shared with the apps, which keep radio calibration here; the launcher keeps one flag.
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);

    settings_read(&g_settings);
    display_start();
    clock_start();
    display_lock();
    home_show();
    lv_timer_create(dim, 500, NULL);
    display_unlock();
    display_brightness(g_settings.brightness);

    // BOOT is "home" here, as holding it is inside an app.
    gpio_config_t boot = {.pin_bit_mask = 1ULL << PIN_BOOT, .mode = GPIO_MODE_INPUT, .pull_up_en = GPIO_PULLUP_ENABLE};
    gpio_config(&boot);
    bool was_down = false;
    for (;;) {
        // 30 ms between looks is also the debounce.
        bool down = gpio_get_level(PIN_BOOT) == 0;
        if (down && !was_down) {
            display_lock();
            home_show();
            display_unlock();
        }
        was_down = down;
        vTaskDelay(pdMS_TO_TICKS(30));
    }
}
