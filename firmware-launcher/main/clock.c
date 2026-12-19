// Waveshare's notes list a PCF85063 clock chip on this board, but on the one this was
// written for nothing answers at its address: a scan of the bus on 2026-12-19 found only
// 0x18 and 0x40 (audio), 0x34 (power), 0x5a (touch) and 0x6b (motion). So there is no
// chip to keep the time while the power is off.
//
// What does work: the processor's timer keeps running through a restart, and leaving an
// app is a restart, so the time survives going in and out of apps (seen on the board the
// same day). After a real loss of power it has to be set again, and the screens say so.
//
// No time zones: the clock holds wall-clock time and treats it as UTC throughout.
#include "clock.h"
#include <stdio.h>
#include <sys/time.h>
#include "esp_app_desc.h"
#include "esp_log.h"
#include "nvs.h"

static const char *TAG = "clock";
static bool s_set;

// When this firmware was built: the earliest the real time can be.
static time_t built(void) {
    const esp_app_desc_t *d = esp_app_get_description();
    char stamp[48];
    struct tm tm = {0};
    snprintf(stamp, sizeof stamp, "%s %s", d->date, d->time);
    return strptime(stamp, "%b %d %Y %H:%M:%S", &tm) ? mktime(&tm) : 0;
}

// Whether a person has set the time is kept in flash; the time itself cannot be.
static void remember_set(bool set) {
    nvs_handle_t h;
    if (nvs_open("launcher", NVS_READWRITE, &h) != ESP_OK) return;
    nvs_set_u8(h, "time_set", set);
    nvs_commit(h);
    nvs_close(h);
}

void clock_start(void) {
    nvs_handle_t h;
    uint8_t set = 0;
    if (nvs_open("launcher", NVS_READONLY, &h) == ESP_OK) { nvs_get_u8(h, "time_set", &set); nvs_close(h); }

    // A timer reading from before this firmware existed means the power was lost and the
    // count began again from 1970. The build time is then the best guess, marked as one.
    time_t floor = built();
    bool lost = time(NULL) < floor;
    if (lost) {
        struct timeval tv = {.tv_sec = floor};
        settimeofday(&tv, NULL);
        if (set) remember_set(false);
        set = 0;
    }
    s_set = set;
    ESP_LOGI(TAG, "time %s; %s", lost ? "lost with the power, guessing the build time" : "kept through the restart",
             s_set ? "set by hand" : "not set by hand");
}

void clock_now(struct tm *out) {
    time_t t = time(NULL);
    gmtime_r(&t, out);
}

void clock_text(char *out, size_t size) {
    struct tm tm;
    clock_now(&tm);
    snprintf(out, size, "%d:%02d %s", tm.tm_hour % 12 ? tm.tm_hour % 12 : 12, tm.tm_min, tm.tm_hour < 12 ? "AM" : "PM");
}

void clock_set(int hour, int minute) {
    struct tm tm;
    clock_now(&tm);
    tm.tm_hour = hour; tm.tm_min = minute; tm.tm_sec = 0;
    struct timeval tv = {.tv_sec = mktime(&tm)};
    settimeofday(&tv, NULL);
    s_set = true;
    remember_set(true);
}

bool clock_is_set(void) { return s_set; }
