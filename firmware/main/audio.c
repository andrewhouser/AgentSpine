// Microphones in, speaker out, through the board package's two codecs (ES7210 and ES8311).
//
// Plain stereo I2S both ways at 24 kHz. On the way in, the left slot is the first front
// microphone and the right slot the second; only the left is kept, because averaging two
// microphones comb-filters a voice that is off to one side.
//
// The published board package (3.0.2) has only this simple mode. Waveshare's own repo carries
// a newer one with a four-slot microphone stream that includes the speaker's signal as an
// echo reference. That only matters once the device listens while it speaks (a wake word,
// barge-in), which tap-to-talk never does; PLAN-open-work section 21 ED4 is where it comes back.
//
// Each codec is opened only while it is in use, so the amplifier is off (no hiss, less
// battery) whenever the device is not speaking. UNVERIFIED on the board: that the left slot
// really is a microphone, and that opening and closing one side leaves the other alone.
#include "audio.h"

#include "bsp/esp32_s3_touch_amoled_1_75.h"
#include "config.h"
#include "esp_check.h"
#include "esp_log.h"

static const char *TAG = "audio";
static esp_codec_dev_handle_t s_speaker, s_mic;

#define RX_SLOTS 2
#define RX_KEEP 0 // left
#define RX_FRAMES 480 // 20 ms
static int16_t s_rx[RX_FRAMES * RX_SLOTS];

#define TX_FRAMES 1024
static int16_t s_tx[TX_FRAMES * 2];
// Position in the source block, 16.16 fixed point, carried across calls so a stream
// resampled in pieces has no click at each join.
static uint32_t s_phase;

esp_err_t audio_init(void)
{
    const i2s_std_config_t i2s = {
        .clk_cfg = I2S_STD_CLK_DEFAULT_CONFIG(AUDIO_RATE),
        .gpio_cfg = {.bclk = BSP_I2S_SCLK, .din = BSP_I2S_DSIN, .dout = BSP_I2S_DOUT, .mclk = BSP_I2S_MCLK, .ws = BSP_I2S_LCLK},
        .slot_cfg = I2S_STD_PHILIP_SLOT_DEFAULT_CONFIG(I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_STEREO),
    };
    ESP_RETURN_ON_ERROR(bsp_i2c_init(), TAG, "i2c");
    ESP_RETURN_ON_ERROR(bsp_audio_init(&i2s), TAG, "i2s");
    s_speaker = bsp_audio_codec_speaker_init();
    s_mic = bsp_audio_codec_microphone_init();
    return s_speaker && s_mic ? ESP_OK : ESP_FAIL;
}

esp_err_t audio_record_start(void)
{
    esp_codec_dev_sample_info_t fs = {.bits_per_sample = 16, .channel = RX_SLOTS, .sample_rate = AUDIO_RATE};
    if (esp_codec_dev_open(s_mic, &fs) != ESP_CODEC_DEV_OK) return ESP_FAIL;
    esp_codec_dev_set_in_gain(s_mic, MIC_GAIN_DB);
    return ESP_OK;
}

size_t audio_record_read(int16_t *mono, size_t max)
{
    size_t frames = max < RX_FRAMES ? max : RX_FRAMES;
    if (esp_codec_dev_read(s_mic, s_rx, (int)(frames * RX_SLOTS * sizeof(int16_t))) != ESP_CODEC_DEV_OK) return 0;
    for (size_t i = 0; i < frames; i++) mono[i] = s_rx[i * RX_SLOTS + RX_KEEP];
    return frames;
}

void audio_record_stop(void)
{
    esp_codec_dev_close(s_mic);
}

esp_err_t audio_play_start(void)
{
    esp_codec_dev_sample_info_t fs = {.bits_per_sample = 16, .channel = 2, .sample_rate = AUDIO_RATE};
    if (esp_codec_dev_open(s_speaker, &fs) != ESP_CODEC_DEV_OK) return ESP_FAIL;
    esp_codec_dev_set_out_vol(s_speaker, SPEAKER_VOLUME);
    s_phase = 0;
    return ESP_OK;
}

esp_err_t audio_play_write(const int16_t *frames, size_t count, int rate, int channels)
{
    if (rate <= 0 || channels < 1 || !count) return ESP_OK;
    const uint32_t step = (uint32_t)(((uint64_t)rate << 16) / AUDIO_RATE);
    const uint64_t end = (uint64_t)count << 16;
    uint64_t pos = s_phase;
    size_t out = 0;
    while (pos < end) {
        // Mono goes to both sides. A stereo source keeps only its left channel: one small speaker.
        int16_t v = frames[(size_t)(pos >> 16) * channels];
        s_tx[out * 2] = v;
        s_tx[out * 2 + 1] = v;
        pos += step;
        if (++out == TX_FRAMES) {
            if (esp_codec_dev_write(s_speaker, s_tx, (int)sizeof s_tx) != ESP_CODEC_DEV_OK) return ESP_FAIL;
            out = 0;
        }
    }
    s_phase = (uint32_t)(pos - end);
    if (out && esp_codec_dev_write(s_speaker, s_tx, (int)(out * 2 * sizeof(int16_t))) != ESP_CODEC_DEV_OK) return ESP_FAIL;
    return ESP_OK;
}

void audio_play_stop(void)
{
    esp_codec_dev_close(s_speaker);
}
