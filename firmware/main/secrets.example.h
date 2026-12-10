// Copy to secrets.h (gitignored) and fill in. Nothing in this file is ever committed with real values.
#pragma once

// 2.4 GHz only: the ESP32-S3 has no 5 GHz radio.
#define SPINE_WIFI_SSID "your-network"
#define SPINE_WIFI_PASSWORD "your-password"

// Where the dashboard listens, as the device sees it on the LAN. No trailing slash.
// The server must bind beyond localhost (DASHBOARD_HOST) for the device to reach it.
#define SPINE_SERVER_URL "http://192.168.0.10:8787"

// DASHBOARD_TOKEN from the server's .env. This is the general key (it opens every route),
// so a lost device means rotating it. Leave "" only if the server runs with no token.
#define SPINE_DASHBOARD_TOKEN ""
