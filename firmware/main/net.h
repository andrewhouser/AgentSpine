#pragma once
#include <stdbool.h>
#include <stdint.h>

/** Start joining Wi-Fi. Returns at once; the join (and every rejoin) happens in the background. */
void net_start(void);
/** True once the device has an address, waiting up to `timeout_ms` for one. */
bool net_wait(uint32_t timeout_ms);
