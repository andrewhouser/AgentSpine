#include "wifi.h"
#include <string.h>
#include "esp_event.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_wifi.h"

#define NETS  12
#define TRIES 3     // a right password can still miss once on a weak signal

static const char *TAG = "wifi";
static volatile wifi_state_t s_state;
static wifi_net_t s_nets[NETS];
static volatile int s_count;
static bool s_ready, s_on;
static int s_tries;

// Runs on the system event task. The screens only read s_state and, after WIFI_FOUND,
// the list, so nothing here needs the display lock.
static void on_event(void *arg, esp_event_base_t base, int32_t id, void *data) {
    if (base == WIFI_EVENT && id == WIFI_EVENT_SCAN_DONE && s_state == WIFI_SCANNING) {
        static wifi_ap_record_t recs[24];
        uint16_t n = 24;
        int count = 0;
        // Records come strongest first. A network with several access points is listed once.
        if (esp_wifi_scan_get_ap_records(&n, recs) != ESP_OK) n = 0;
        for (int i = 0; i < n && count < NETS; i++) {
            const char *ssid = (const char *)recs[i].ssid;
            bool seen = !ssid[0];       // hidden networks have no name to show
            for (int k = 0; k < count; k++) seen |= !strcmp(s_nets[k].ssid, ssid);
            if (seen) continue;
            strlcpy(s_nets[count].ssid, ssid, sizeof s_nets[0].ssid);
            s_nets[count].rssi = recs[i].rssi;
            s_nets[count++].open = recs[i].authmode == WIFI_AUTH_OPEN;
        }
        s_count = count;
        ESP_LOGI(TAG, "%d networks in range", count);
        s_state = WIFI_FOUND;
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED && s_state == WIFI_JOINING) {
        wifi_event_sta_disconnected_t *why = data;
        ESP_LOGW(TAG, "join try %d failed, reason %d", s_tries + 1, why->reason);
        if (++s_tries < TRIES) esp_wifi_connect();
        else s_state = WIFI_FAILED;
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP && s_state == WIFI_JOINING) {
        ESP_LOGI(TAG, "joined");
        s_state = WIFI_JOINED;
    }
}

static bool on(void) {
    if (!s_ready) {
        ESP_ERROR_CHECK(esp_netif_init());
        ESP_ERROR_CHECK(esp_event_loop_create_default());
        esp_netif_create_default_wifi_sta();
        wifi_init_config_t init = WIFI_INIT_CONFIG_DEFAULT();
        if (esp_wifi_init(&init) != ESP_OK) return false;
        // The network is kept by settings.c, not by the Wi-Fi driver's own store.
        esp_wifi_set_storage(WIFI_STORAGE_RAM);
        esp_event_handler_instance_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, NULL, NULL);
        esp_event_handler_instance_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL, NULL);
        esp_wifi_set_mode(WIFI_MODE_STA);
        s_ready = true;
    }
    if (!s_on && esp_wifi_start() != ESP_OK) return false;
    if (!s_on) ESP_LOGI(TAG, "radio on, %u bytes of memory free", (unsigned)heap_caps_get_free_size(MALLOC_CAP_INTERNAL));
    s_on = true;
    return true;
}

void wifi_scan(void) {
    s_count = 0;
    if (!on()) { s_state = WIFI_FAILED; return; }
    esp_wifi_disconnect();
    s_state = WIFI_SCANNING;
    if (esp_wifi_scan_start(NULL, false) != ESP_OK) s_state = WIFI_FAILED;
}

void wifi_join(const char *ssid, const char *password) {
    if (!on()) { s_state = WIFI_FAILED; return; }
    wifi_config_t cfg = {0};
    strlcpy((char *)cfg.sta.ssid, ssid, sizeof cfg.sta.ssid);
    strlcpy((char *)cfg.sta.password, password, sizeof cfg.sta.password);
    // The strongest access point of the network, not the first one heard (see firmware/main/net.c).
    cfg.sta.scan_method = WIFI_ALL_CHANNEL_SCAN;
    cfg.sta.sort_method = WIFI_CONNECT_AP_BY_SIGNAL;
    s_state = WIFI_IDLE;        // so the disconnect below is not counted as a failed try
    esp_wifi_scan_stop();
    esp_wifi_disconnect();
    esp_wifi_set_config(WIFI_IF_STA, &cfg);
    s_tries = 0;
    s_state = WIFI_JOINING;
    if (esp_wifi_connect() != ESP_OK) s_state = WIFI_FAILED;
}

wifi_state_t wifi_state(void) { return s_state; }

int wifi_found(wifi_net_t *out, int max) {
    int n = s_count < max ? s_count : max;
    memcpy(out, s_nets, n * sizeof *out);
    return n;
}

void wifi_off(void) {
    s_state = WIFI_IDLE;
    if (!s_on) return;
    esp_wifi_scan_stop();
    esp_wifi_disconnect();
    esp_wifi_stop();
    s_on = false;
    ESP_LOGI(TAG, "radio off");
}

bool wifi_is_on(void) { return s_on; }
