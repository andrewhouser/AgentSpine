// Pins and display numbers for the Waveshare ESP32-S3-Touch-AMOLED-1.75. The same values
// as the Sweep firmware, where they were proven on the board on 2026-12-19.
#pragma once

#define LCD_RES        466
#define PIN_LCD_CS     12
#define PIN_LCD_CLK    38
#define PIN_LCD_D0     4
#define PIN_LCD_D1     5
#define PIN_LCD_D2     6
#define PIN_LCD_D3     7
#define PIN_LCD_RST    39
#define PIN_LCD_TE     13
#define PIN_I2C_SCL    14
#define PIN_I2C_SDA    15
#define PIN_TOUCH_INT  11
#define PIN_TOUCH_RST  40
#define PIN_BOOT       0

#define LCD_CLOCK_HZ   (80 * 1000 * 1000)
#define BAND_ROWS      32
#define TE_WAIT_MS     20
#define BRIGHT_IDLE    12      // percent; the lit level is a setting
#define IDLE_DIM_MS    30000
// How long "Starting ..." stays up before the restart, so the frame reaches the panel.
#define LAUNCH_DELAY_MS 150
// A join that has not finished by now is called failed. Home routers answer in 2 to 5 s.
#define JOIN_WAIT_MS   20000
