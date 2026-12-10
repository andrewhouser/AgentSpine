#pragma once

typedef enum {
    UI_STARTING, // joining Wi-Fi, finding the server
    UI_IDLE,
    UI_LISTENING,
    UI_THINKING,
    UI_SPEAKING,
    UI_PROBLEM,
} ui_state_t;

/** Bring up the display and touch. `on_tap` is called (from the LVGL task) for a tap anywhere. */
void ui_init(void (*on_tap)(void));
/** Show a state and a line or two of text under it. Safe from any task. `text` may be NULL. */
void ui_show(ui_state_t state, const char *text);
/** Screen brightness, 0 to 100. */
void ui_brightness(int percent);
