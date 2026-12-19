// Wi-Fi station: join the network chosen in the launcher's Settings (settings.c), or the one in
// secrets.h when none was chosen there, and keep rejoining for as long as the device is on.
#include "net.h"

#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "secrets.h"
#include "settings.h"
#include <string.h>

static const char *TAG = "net";
static EventGroupHandle_t s_events;
#define GOT_IP BIT0

static void on_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        esp_wifi_connect();
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        // No back-off and no give-up: a desk device has nothing better to do than rejoin, and
        // the router rebooting must not need a button press.
        xEventGroupClearBits(s_events, GOT_IP);
        esp_wifi_connect();
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        xEventGroupSetBits(s_events, GOT_IP);
        ESP_LOGI(TAG, "joined");
    }
}

bool net_allowed(void)
{
    settings_t set;
    settings_read(&set);
    return set.wifi_on;
}

void net_start(void)
{
    settings_t set;
    settings_read(&set);
    const char *ssid = set.ssid[0] ? set.ssid : SPINE_WIFI_SSID;
    const char *password = set.ssid[0] ? set.password : SPINE_WIFI_PASSWORD;
    ESP_LOGI(TAG, "network from %s", set.ssid[0] ? "Settings" : "secrets.h");
    s_events = xEventGroupCreate();
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&init));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, NULL, NULL));
    ESP_ERROR_CHECK(esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL, NULL));

    wifi_config_t cfg = {0};
    strlcpy((char *)cfg.sta.ssid, ssid, sizeof cfg.sta.ssid);
    strlcpy((char *)cfg.sta.password, password, sizeof cfg.sta.password);
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    ESP_ERROR_CHECK(esp_wifi_set_config(WIFI_IF_STA, &cfg));
    ESP_ERROR_CHECK(esp_wifi_start());
}

bool net_wait(uint32_t timeout_ms)
{
    return (xEventGroupWaitBits(s_events, GOT_IP, pdFALSE, pdTRUE, pdMS_TO_TICKS(timeout_ms)) & GOT_IP) != 0;
}
