// The time of day. The board has no clock chip that answers (see clock.c), so the time
// is kept by the processor's own timer: through restarts, not through a loss of power.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <time.h>

void clock_start(void);
void clock_now(struct tm *out);
// "10:42 PM"
void clock_text(char *out, size_t size);
void clock_set(int hour, int minute);
// False when the time is only a guess (the moment this firmware was built).
bool clock_is_set(void);
