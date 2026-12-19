// The same file sits in every firmware the launcher can start. Keep the copies identical.
//
// The launcher starts an app by marking its slot as the one to boot and restarting. The
// first thing the app does is mark the launcher again, so every later restart goes back
// to the launcher: holding BOOT, a crash, or power off and on. An app that crashes at
// start-up therefore shows the launcher, not a restart loop (the first Sweep flash on
// 2026-12-19 looped like that and had to be rescued over USB by hand).
#include "launcher.h"
#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_partition.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

#define BOOT_PIN GPIO_NUM_0
#define HOLD_MS  1500       // long enough that a normal press never leaves the app
#define LOOK_MS  50

static void watch_button(void *arg) {
    int held = 0;
    for (;;) {
        held = gpio_get_level(BOOT_PIN) == 0 ? held + LOOK_MS : 0;
        if (held >= HOLD_MS) {
            // Restart only after the button is let go: BOOT held down while the chip
            // starts is also how it is told to wait for a USB flash.
            while (gpio_get_level(BOOT_PIN) == 0) vTaskDelay(pdMS_TO_TICKS(LOOK_MS));
            esp_restart();
        }
        vTaskDelay(pdMS_TO_TICKS(LOOK_MS));
    }
}

void launcher_init(void) {
    const esp_partition_t *launcher = esp_partition_find_first(ESP_PARTITION_TYPE_APP, ESP_PARTITION_SUBTYPE_APP_FACTORY, NULL);
    if (!launcher || launcher == esp_ota_get_running_partition()) return;
    // For the factory slot this just clears the "boot this slot" record.
    esp_err_t err = esp_ota_set_boot_partition(launcher);
    if (err != ESP_OK) ESP_LOGW("launcher", "could not set the launcher to start next: %s", esp_err_to_name(err));
    gpio_set_direction(BOOT_PIN, GPIO_MODE_INPUT);
    gpio_set_pull_mode(BOOT_PIN, GPIO_PULLUP_ONLY);
    xTaskCreate(watch_button, "launcher", 2048, NULL, 1, NULL);
}
