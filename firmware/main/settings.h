// What the Settings screen in the launcher saves, and every firmware on the board reads.
// The same file sits in each of them (firmware-launcher/, firmware/, and Sweep). Keep the
// copies identical.
#pragma once
#include <stdbool.h>

typedef struct {
    bool wifi_on;           // off: no app joins or listens to Wi-Fi
    bool bluetooth_on;      // off: no app listens to Bluetooth
    int brightness;         // percent, SETTINGS_DIMMEST to 100
    char ssid[33];          // the Wi-Fi network to join; empty when none was chosen
    char password[65];
} settings_t;

// Below this the panel is hard to read in a lit room, and a black screen has no way back.
#define SETTINGS_DIMMEST 20

// Call after nvs_flash_init. Anything never saved comes back as its default
// (both radios on, 80 percent, no network).
void settings_read(settings_t *out);
void settings_write(const settings_t *in);
