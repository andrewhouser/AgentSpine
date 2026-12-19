// The way back to the board's launcher (firmware-launcher/ in the AgentSpine repo).
#pragma once

// Call first in app_main. Does nothing when this firmware was flashed on its own.
void launcher_init(void);
