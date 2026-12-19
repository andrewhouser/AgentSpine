// Kept in the settings area of flash that all the firmwares share. The Wi-Fi password is
// stored as typed, unencrypted: anyone holding the board and a USB cable can read it, the
// same as the one compiled into the AgentSpine firmware before this existed.
#include "settings.h"
#include <string.h>
#include "nvs.h"

#define SPACE "device"

void settings_read(settings_t *out) {
    *out = (settings_t){.wifi_on = true, .bluetooth_on = true, .brightness = 80};
    nvs_handle_t h;
    if (nvs_open(SPACE, NVS_READONLY, &h) != ESP_OK) return;
    uint8_t v;
    if (nvs_get_u8(h, "wifi_on", &v) == ESP_OK) out->wifi_on = v;
    if (nvs_get_u8(h, "bt_on", &v) == ESP_OK) out->bluetooth_on = v;
    if (nvs_get_u8(h, "bright", &v) == ESP_OK && v >= SETTINGS_DIMMEST && v <= 100) out->brightness = v;
    size_t n = sizeof out->ssid;
    if (nvs_get_str(h, "ssid", out->ssid, &n) != ESP_OK) out->ssid[0] = 0;
    n = sizeof out->password;
    if (nvs_get_str(h, "pass", out->password, &n) != ESP_OK) out->password[0] = 0;
    nvs_close(h);
}

void settings_write(const settings_t *in) {
    nvs_handle_t h;
    if (nvs_open(SPACE, NVS_READWRITE, &h) != ESP_OK) return;
    nvs_set_u8(h, "wifi_on", in->wifi_on);
    nvs_set_u8(h, "bt_on", in->bluetooth_on);
    nvs_set_u8(h, "bright", (uint8_t)in->brightness);
    nvs_set_str(h, "ssid", in->ssid);
    nvs_set_str(h, "pass", in->password);
    nvs_commit(h);
    nvs_close(h);
}
