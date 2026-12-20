#pragma once
#include <stdbool.h>
#include <stdint.h>

/** False when Wi-Fi is switched off in the launcher's Settings; net_start then does nothing. */
bool net_allowed(void);
/** Start joining Wi-Fi. Returns at once; the join (and every rejoin) happens in the background. */
void net_start(void);
/** Why the last try at joining failed, in words for the screen. Never NULL. */
const char *net_problem(void);
/** True once the device has an address, waiting up to `timeout_ms` for one. */
bool net_wait(uint32_t timeout_ms);
