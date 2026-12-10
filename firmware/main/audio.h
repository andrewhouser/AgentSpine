#pragma once
#include "esp_err.h"
#include <stddef.h>
#include <stdint.h>

esp_err_t audio_init(void);

/** Open the microphones. Pair with audio_record_stop. */
esp_err_t audio_record_start(void);
/** Block for up to `max` mono samples at AUDIO_RATE. Returns how many were written, 0 on error. */
size_t audio_record_read(int16_t *mono, size_t max);
void audio_record_stop(void);

/** Open the speaker (this also switches the amplifier on). Pair with audio_play_stop. */
esp_err_t audio_play_start(void);
/**
 * Play interleaved 16-bit frames recorded at `rate` with `channels` channels (1 or 2).
 * Any rate is accepted; anything but AUDIO_RATE is resampled by nearest sample, which is
 * good enough for speech and costs nothing.
 */
esp_err_t audio_play_write(const int16_t *frames, size_t count, int rate, int channels);
void audio_play_stop(void);
