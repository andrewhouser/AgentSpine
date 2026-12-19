// AgentSpine on a Waveshare ESP32-S3-Touch-AMOLED-1.75: tap the face, talk, tap again, hear
// the answer.
//
// The device is a microphone, a speaker and a screen. Speech-to-text, the model and
// text-to-speech all stay on the AgentSpine server, reached over the LAN with the routes the
// web client's hands-free mode already uses (see api.h). A device turn is an ordinary chat
// run, so every server rule about private material and approvals applies to it unchanged,
// and the device has no way to approve anything.
//
// Tap-to-talk, not a wake word, for the first version: it needs no always-on microphone
// (battery), no on-device speech model, and no echo cancelling.
#include "settings.h"
#include "launcher.h"
#include "api.h"
#include "audio.h"
#include "config.h"
#include "driver/gpio.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "net.h"
#include "nvs_flash.h"
#include "ui.h"
#include <stdlib.h>
#include <string.h>

static const char *TAG = "spine";

typedef enum { EV_TAP, EV_NEW_THREAD } event_t;
static QueueHandle_t s_events;

static int16_t *s_take; // one utterance, in PSRAM
#define TAKE_SAMPLES (TURN_MAX_SECONDS * AUDIO_RATE)

static voice_status_t s_voice;
static long s_conversation;

// The BOOT button (GPIO0, low when pressed) starts a new thread. The PWR button is left to
// the power chip.
#define BUTTON_NEW_THREAD GPIO_NUM_0

static void on_tap(void)
{
    event_t e = EV_TAP;
    xQueueSend(s_events, &e, 0);
}

static void IRAM_ATTR on_button(void *arg)
{
    event_t e = EV_NEW_THREAD;
    BaseType_t woken = pdFALSE;
    xQueueSendFromISR(s_events, &e, &woken);
    if (woken) portYIELD_FROM_ISR();
}

/** A tap since the last look: "stop what you are doing". Other events are dropped while busy. */
static bool tapped(void)
{
    event_t e;
    while (xQueueReceive(s_events, &e, 0)) {
        if (e == EV_TAP) return true;
    }
    return false;
}

static void note(const char *text)
{
    ui_show(UI_THINKING, text);
}

/** Show a problem long enough to read; a tap dismisses it. */
static void problem(const char *text)
{
    event_t e;
    ui_show(UI_PROBLEM, text);
    xQueueReset(s_events);
    xQueueReceive(s_events, &e, pdMS_TO_TICKS(6000));
}

static size_t record(void)
{
    if (audio_record_start() != ESP_OK) {
        ESP_LOGE(TAG, "the microphone did not open");
        return 0;
    }
    ui_show(UI_LISTENING, "Tap when you're done");
    size_t n = 0;
    while (n < TAKE_SAMPLES && !tapped()) {
        size_t got = audio_record_read(s_take + n, TAKE_SAMPLES - n);
        if (!got) break;
        n += got;
    }
    audio_record_stop();
    return n;
}

static void turn(void)
{
    size_t samples = record();
    if (samples < (size_t)AUDIO_RATE * TURN_MIN_MS / 1000) return;

    ui_show(UI_THINKING, "Transcribing");
    char *heard = api_listen(s_take, samples, s_voice.wake_word);
    if (!heard) return problem(api_error());
    if (!*heard) {
        free(heard);
        return problem("Didn't catch that");
    }
    ui_show(UI_THINKING, heard);

    // One thread per power-on unless BOOT asks for a new one. A thread deleted from another
    // client answers 404 (-1 here); start a fresh one once rather than fail the turn.
    long run = 0;
    for (int attempt = 0; attempt < 2 && run <= 0; attempt++) {
        if (!s_conversation) s_conversation = api_new_conversation();
        if (!s_conversation) break;
        run = api_send(s_conversation, heard);
        if (run == -1) s_conversation = 0;
    }
    free(heard);
    if (run <= 0) return problem(api_error());

    xQueueReset(s_events); // taps made while transcribing were impatience, not "stop"
    char *answer = api_wait_answer(run, tapped, note);
    if (!answer) return problem(api_error());

    ui_show(UI_SPEAKING, answer);
    bool spoken = api_say(answer, tapped);
    free(answer);
    if (!spoken) problem(api_error());
}

// The lit brightness, from the launcher's Settings.
static int s_bright = BRIGHTNESS_ACTIVE;

static void session(void *arg)
{
    settings_t set;
    settings_read(&set);
    s_bright = set.brightness;
    ui_brightness(s_bright);
    if (!net_allowed()) {
        // Nothing here works without the network. Holding BOOT goes back to the launcher.
        ui_show(UI_PROBLEM, "Wi-Fi is off. Turn it on in Settings.");
        vTaskDelete(NULL);
    }
    ui_show(UI_STARTING, "Joining Wi-Fi");
    net_start();
    while (!net_wait(10000)) ui_show(UI_STARTING, "Still looking for the Wi-Fi network");

    ui_show(UI_STARTING, "Finding AgentSpine");
    while (!api_voice_status(&s_voice)) {
        ui_show(UI_PROBLEM, api_error());
        vTaskDelay(pdMS_TO_TICKS(5000));
    }
    // Said once at start. The turn itself reports the same thing if it is still true then.
    if (!s_voice.listen_ready || !s_voice.speak_ready) problem(s_voice.reason);

    for (;;) {
        ui_show(UI_IDLE, NULL);
        ui_brightness(s_bright);
        xQueueReset(s_events);
        event_t e;
        if (!xQueueReceive(s_events, &e, pdMS_TO_TICKS(IDLE_DIM_SECONDS * 1000))) {
            ui_brightness(BRIGHTNESS_IDLE);
            xQueueReceive(s_events, &e, portMAX_DELAY);
            ui_brightness(s_bright);
        }
        if (e == EV_NEW_THREAD) {
            s_conversation = 0;
            ui_show(UI_IDLE, "New conversation");
            vTaskDelay(pdMS_TO_TICKS(1200)); // also swallows the button's bounce
            continue;
        }
        turn();
    }
}

void app_main(void)
{
    launcher_init();
    esp_err_t err = nvs_flash_init(); // Wi-Fi keeps its calibration here
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);

    s_events = xQueueCreate(8, sizeof(event_t));
    s_take = heap_caps_malloc(TAKE_SAMPLES * sizeof(int16_t), MALLOC_CAP_SPIRAM);
    ESP_ERROR_CHECK(s_take ? ESP_OK : ESP_ERR_NO_MEM);

    ui_init(on_tap);
    if (audio_init() != ESP_OK) {
        ESP_LOGE(TAG, "audio did not start");
        ui_show(UI_PROBLEM, "The microphone or speaker did not start");
        return;
    }

    gpio_config_t button = {
        .intr_type = GPIO_INTR_NEGEDGE,
        .mode = GPIO_MODE_INPUT,
        .pin_bit_mask = 1ULL << BUTTON_NEW_THREAD,
        .pull_up_en = GPIO_PULLUP_ENABLE,
    };
    gpio_config(&button);
    gpio_install_isr_service(0);
    gpio_isr_handler_add(BUTTON_NEW_THREAD, on_button, NULL);

    // TLS (if the server URL is https) and cJSON both want room.
    xTaskCreate(session, "session", 12288, NULL, 5, NULL);
}
