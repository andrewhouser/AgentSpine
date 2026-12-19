// The round AMOLED panel, its touch layer, and the LVGL task that draws on it.
#pragma once
#include <stdbool.h>

void display_start(void);
// Hold this around every LVGL call made outside an LVGL callback.
void display_lock(void);
void display_unlock(void);
void display_brightness(int percent);
