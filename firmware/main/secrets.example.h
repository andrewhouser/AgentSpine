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

// Better: the device's own narrow token (DEVICE_TOKEN in the server's .env, 32 characters or
// more). It opens only the voice routes and the threads this device starts. When this is set
// the dashboard token above is not sent, so leave that one empty.
#define SPINE_DEVICE_TOKEN ""

// Optional, for use away from home: the server's device door behind Tailscale Funnel
// (DEVICE_PORT in the server's .env), e.g. "https://mini.your-tailnet.ts.net:10000". https only,
// no trailing slash. Tried when the home address above does not answer. Needs a device token.
#define SPINE_PUBLIC_URL ""
