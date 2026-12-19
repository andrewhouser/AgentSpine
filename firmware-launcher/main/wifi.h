// Wi-Fi for the Settings screen only: find the networks in range, and try joining one to
// prove its password before it is saved. The launcher itself uses no network.
#pragma once
#include <stdbool.h>

typedef enum { WIFI_IDLE, WIFI_SCANNING, WIFI_FOUND, WIFI_JOINING, WIFI_JOINED, WIFI_FAILED } wifi_state_t;
typedef struct { char ssid[33]; int rssi; bool open; } wifi_net_t;

// Each returns at once; watch wifi_state() for the outcome.
void wifi_scan(void);
void wifi_join(const char *ssid, const char *password);
wifi_state_t wifi_state(void);
// The networks of the last scan, strongest first, each name once.
int wifi_found(wifi_net_t *out, int max);
// Radio off. Safe to call when it never started.
void wifi_off(void);
bool wifi_is_on(void);
