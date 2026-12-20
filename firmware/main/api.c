#include "api.h"

#include "audio.h"
#include "cJSON.h"
#include "config.h"
#include "esp_crt_bundle.h"
#include "esp_heap_caps.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "secrets.h"
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *TAG = "api";
static char s_error[96];

const char *api_error(void)
{
    return s_error;
}

static void fail(const char *fmt, ...)
{
    va_list args;
    va_start(args, fmt);
    vsnprintf(s_error, sizeof s_error, fmt, args);
    va_end(args);
    ESP_LOGW(TAG, "%s", s_error);
}

static int64_t now_ms(void)
{
    return esp_timer_get_time() / 1000;
}

// --- one HTTP exchange, in the three steps the streaming calls need: open, write, read ---

// A secrets.h written before these two existed still builds: home address and full token only.
#ifndef SPINE_PUBLIC_URL
#define SPINE_PUBLIC_URL ""
#endif
#ifndef SPINE_DEVICE_TOKEN
#define SPINE_DEVICE_TOKEN ""
#endif
#define HAS_PUBLIC (sizeof(SPINE_PUBLIC_URL) > 1)
#define HAS_DEVICE_TOKEN (sizeof(SPINE_DEVICE_TOKEN) > 1)

// Which address is in use: the one at home, or the public one (the server's device door behind
// Tailscale Funnel) for when the device is on some other network. Chosen at start by
// api_voice_status, which tries home and then the public one.
static bool s_public;

static esp_http_client_handle_t req_open(esp_http_client_method_t method, const char *path, const char *type, size_t body_len, int timeout_ms)
{
    char url[256];
    // The full dashboard token is never sent to the public address: only the narrow device
    // token may leave the house.
    if (s_public && !HAS_DEVICE_TOKEN) {
        fail("The public address needs a device token");
        return NULL;
    }
    snprintf(url, sizeof url, "%s%s", s_public ? SPINE_PUBLIC_URL : SPINE_SERVER_URL, path);
    esp_http_client_config_t cfg = {
        .buffer_size = 4096,
        // Only used for an https:// address (the public one always is), and then only a publicly
        // trusted certificate passes. A self-signed one on the LAN will not; use http:// there.
        .crt_bundle_attach = esp_crt_bundle_attach,
        .method = method,
        .timeout_ms = timeout_ms,
        .url = url,
    };
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (!c) return NULL;
    // With a device token the dashboard token is not sent at all, at home or away.
    if (HAS_DEVICE_TOKEN) esp_http_client_set_header(c, "X-Device-Token", SPINE_DEVICE_TOKEN);
    else if (sizeof(SPINE_DASHBOARD_TOKEN) > 1) esp_http_client_set_header(c, "X-Dashboard-Token", SPINE_DASHBOARD_TOKEN);
    if (type) esp_http_client_set_header(c, "Content-Type", type);
    if (esp_http_client_open(c, (int)body_len) != ESP_OK) {
        esp_http_client_cleanup(c);
        fail("can't reach AgentSpine");
        return NULL;
    }
    return c;
}

static bool req_write(esp_http_client_handle_t c, const void *data, size_t len)
{
    const char *p = data;
    while (len) {
        int n = esp_http_client_write(c, p, (int)len);
        if (n <= 0) {
            fail("the connection dropped while sending");
            return false;
        }
        p += n;
        len -= (size_t)n;
    }
    return true;
}

/** Read the response headers. The HTTP status, or -1. */
static int req_status(esp_http_client_handle_t c)
{
    if (esp_http_client_fetch_headers(c) < 0) {
        fail("AgentSpine did not answer in time");
        return -1;
    }
    return esp_http_client_get_status_code(c);
}

static void req_close(esp_http_client_handle_t c)
{
    esp_http_client_close(c);
    esp_http_client_cleanup(c);
}

// A thread with a long history is the largest JSON this device asks for, and it never asks
// for one; a quarter megabyte is far above any reply it does read.
#define BODY_CAP (256 * 1024)

static char *read_all(esp_http_client_handle_t c)
{
    size_t cap = 2048, len = 0;
    char *out = heap_caps_malloc(cap, MALLOC_CAP_SPIRAM);
    while (out) {
        if (len + 1 >= cap) {
            if (cap >= BODY_CAP) break;
            char *bigger = heap_caps_realloc(out, cap * 2, MALLOC_CAP_SPIRAM);
            if (!bigger) break;
            out = bigger;
            cap *= 2;
        }
        int n = esp_http_client_read(c, out + len, (int)(cap - len - 1));
        if (n <= 0) break;
        len += (size_t)n;
    }
    if (out) out[len] = 0;
    return out;
}

/** A JSON call. The parsed answer for a 2xx (caller deletes), else NULL with api_error set. */
static cJSON *call(esp_http_client_method_t method, const char *path, const char *body, int timeout_ms, int *status_out)
{
    size_t len = body ? strlen(body) : 0;
    int status = -1;
    char *text = NULL;
    esp_http_client_handle_t c = req_open(method, path, body ? "application/json" : NULL, len, timeout_ms);
    if (c) {
        if (req_write(c, body, len) && (status = req_status(c)) > 0) text = read_all(c);
        req_close(c);
    }
    if (status_out) *status_out = status;
    if (!text) return NULL;

    cJSON *json = cJSON_Parse(text);
    free(text);
    if (status >= 300) {
        const cJSON *error = cJSON_GetObjectItem(json, "error");
        if (cJSON_IsString(error)) fail("%s", error->valuestring);
        else fail("AgentSpine answered HTTP %d", status);
        cJSON_Delete(json);
        return NULL;
    }
    if (!json) fail("AgentSpine sent an answer this device can't read");
    return json;
}

static char *json_body(const char *key, const char *value)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, key, value);
    char *text = cJSON_PrintUnformatted(o);
    cJSON_Delete(o);
    return text;
}

static void copy_string(char *to, size_t size, const cJSON *from)
{
    strlcpy(to, cJSON_IsString(from) ? from->valuestring : "", size);
}

// --- status ---

bool api_voice_status(voice_status_t *out)
{
    // Home answers in well under a second when the device is at home, so it gets a short wait;
    // away, that wait is all the fallback costs. The public address goes through a TLS
    // handshake, often over a phone's hotspot, and gets the full one.
    s_public = false;
    cJSON *j = call(HTTP_METHOD_GET, "/api/voice", NULL, HOME_PROBE_MS, NULL);
    if (!j && HAS_PUBLIC) {
        s_public = true;
        j = call(HTTP_METHOD_GET, "/api/voice", NULL, REQUEST_TIMEOUT_MS, NULL);
    }
    if (!j) return false;
    ESP_LOGI(TAG, "using the %s address with the %s token", s_public ? "public" : "home", HAS_DEVICE_TOKEN ? "device" : "dashboard");
    out->listen_ready = cJSON_IsTrue(cJSON_GetObjectItem(j, "listenReady"));
    out->speak_ready = cJSON_IsTrue(cJSON_GetObjectItem(j, "speakReady"));
    copy_string(out->reason, sizeof out->reason, cJSON_GetObjectItem(j, out->listen_ready ? "speakReason" : "listenReason"));
    copy_string(out->wake_word, sizeof out->wake_word, cJSON_GetObjectItem(cJSON_GetObjectItem(j, "defaults"), "wakeWord"));
    cJSON_Delete(j);
    return true;
}

// --- speech to text ---

static void url_encode(char *out, size_t size, const char *in)
{
    static const char HEX[] = "0123456789ABCDEF";
    size_t o = 0;
    for (const unsigned char *p = (const unsigned char *)in; *p && o + 4 < size; p++) {
        if ((*p >= 'a' && *p <= 'z') || (*p >= 'A' && *p <= 'Z') || (*p >= '0' && *p <= '9') || *p == '-' || *p == '_') {
            out[o++] = (char)*p;
        } else {
            out[o++] = '%';
            out[o++] = HEX[*p >> 4];
            out[o++] = HEX[*p & 15];
        }
    }
    out[o] = 0;
}

static void put32(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)v, p[1] = (uint8_t)(v >> 8), p[2] = (uint8_t)(v >> 16), p[3] = (uint8_t)(v >> 24);
}

char *api_listen(const int16_t *pcm, size_t samples, const char *wake_word)
{
    // The server strips a leading wake word from the transcript and refuses a request with
    // none, so one is always sent even though tap-to-talk never waits for it.
    char wake[160], path[224];
    url_encode(wake, sizeof wake, wake_word && *wake_word ? wake_word : "assistant");
    snprintf(path, sizeof path, "/api/voice/listen?mode=turn&wake=%s", wake);

    const uint32_t bytes = (uint32_t)(samples * sizeof(int16_t));
    uint8_t head[44] = "RIFF....WAVEfmt ";
    put32(head + 4, 36 + bytes);
    put32(head + 16, 16);           // fmt chunk size
    head[20] = 1, head[21] = 0;     // PCM
    head[22] = 1, head[23] = 0;     // mono
    put32(head + 24, AUDIO_RATE);
    put32(head + 28, AUDIO_RATE * 2); // bytes per second
    head[32] = 2, head[33] = 0;     // bytes per frame
    head[34] = 16, head[35] = 0;    // bits
    memcpy(head + 36, "data", 4);
    put32(head + 40, bytes);

    int status = -1;
    char *text = NULL;
    esp_http_client_handle_t c = req_open(HTTP_METHOD_POST, path, "audio/wav", sizeof head + bytes, LISTEN_TIMEOUT_MS);
    if (!c) return NULL;
    if (req_write(c, head, sizeof head) && req_write(c, pcm, bytes) && (status = req_status(c)) > 0) text = read_all(c);
    req_close(c);
    if (!text) return NULL;

    cJSON *j = cJSON_Parse(text);
    free(text);
    const cJSON *field = cJSON_GetObjectItem(j, status == 200 ? "text" : "error");
    char *out = NULL;
    if (status == 200) out = strdup(cJSON_IsString(field) ? field->valuestring : "");
    else if (cJSON_IsString(field)) fail("%s", field->valuestring);
    else fail("transcription answered HTTP %d", status);
    cJSON_Delete(j);
    return out;
}

// --- the conversation ---

static long id_from(cJSON *j, const char *key)
{
    const cJSON *id = cJSON_GetObjectItem(j, key);
    long value = cJSON_IsNumber(id) ? (long)id->valuedouble : 0;
    cJSON_Delete(j);
    return value;
}

long api_new_conversation(void)
{
    cJSON *j = call(HTTP_METHOD_POST, "/api/conversations", "{}", REQUEST_TIMEOUT_MS, NULL);
    return j ? id_from(j, "id") : 0;
}

long api_send(long conversation, const char *task)
{
    char path[64];
    snprintf(path, sizeof path, "/api/conversations/%ld/messages", conversation);
    char *body = json_body("task", task);
    int status = 0;
    cJSON *j = call(HTTP_METHOD_POST, path, body, REQUEST_TIMEOUT_MS, &status);
    free(body);
    if (!j) return status == 404 ? -1 : 0;
    return id_from(j, "runId");
}

// --- the run stream (server-sent events) ---

// One event is one line. Tool results can be long; a line over this is dropped whole, which
// is safe because the only lines this device acts on (final, error, run_end) are short.
#define LINE_CAP (256 * 1024)

typedef struct {
    char *text;
    size_t len;
    bool overflow;
    // what the events have said so far
    int after;
    bool ended;
    char *answer;
    char problem[96];
    void (*on_note)(const char *);
} stream_t;

static void on_line(stream_t *s)
{
    if (s->overflow || s->len < 6 || strncmp(s->text, "data: ", 6) != 0) return;
    cJSON *e = cJSON_Parse(s->text + 6);
    if (!e) return;
    const cJSON *seq = cJSON_GetObjectItem(e, "seq"), *type = cJSON_GetObjectItem(e, "type");
    if (cJSON_IsNumber(seq)) s->after = seq->valueint;
    const char *t = cJSON_IsString(type) ? type->valuestring : "";
    if (!strcmp(t, "final")) {
        // More than one can arrive (a run that was told to carry on); the last is the answer.
        const cJSON *summary = cJSON_GetObjectItem(e, "summary");
        free(s->answer);
        s->answer = cJSON_IsString(summary) ? strdup(summary->valuestring) : NULL;
    } else if (!strcmp(t, "error")) {
        copy_string(s->problem, sizeof s->problem, cJSON_GetObjectItem(e, "message"));
    } else if (!strcmp(t, "run_end")) {
        s->ended = true;
    } else if (!strcmp(t, "confirmation") && s->on_note) {
        // The device cannot approve anything, on purpose: approval stays on the phone.
        s->on_note("Waiting for your approval on the phone");
    } else if (!strcmp(t, "queue_wait") && s->on_note) {
        s->on_note("Waiting for the model");
    }
    cJSON_Delete(e);
}

static void feed(stream_t *s, const char *bytes, int n)
{
    for (int i = 0; i < n; i++) {
        char ch = bytes[i];
        if (ch == '\n') {
            s->text[s->len] = 0;
            on_line(s);
            s->len = 0;
            s->overflow = false;
        } else if (ch != '\r') {
            if (s->len + 1 < LINE_CAP) s->text[s->len++] = ch;
            else s->overflow = true;
        }
    }
}

char *api_wait_answer(long run, bool (*cancelled)(void), void (*on_note)(const char *))
{
    static char buf[2048];
    stream_t s = {.after = -1, .on_note = on_note, .text = heap_caps_malloc(LINE_CAP, MALLOC_CAP_SPIRAM)};
    if (!s.text) {
        fail("out of memory");
        return NULL;
    }
    const int64_t give_up = now_ms() + RUN_MAX_SECONDS * 1000LL;
    bool stopped = false;

    while (!s.ended && !stopped && now_ms() < give_up) {
        char path[80];
        // `after` makes a reconnect resume where the last connection stopped, so a dropped
        // Wi-Fi packet costs a second, not the answer.
        snprintf(path, sizeof path, "/api/runs/%ld/stream?after=%d", run, s.after);
        // Node sends the stream's headers with its first write. On a reconnect with nothing
        // new that is the next keepalive, up to 20 s away, so the header wait must outlast it.
        esp_http_client_handle_t c = req_open(HTTP_METHOD_GET, path, NULL, 0, 25000);
        if (c && req_write(c, NULL, 0) && req_status(c) == 200) {
            esp_http_client_set_timeout_ms(c, STREAM_POLL_MS);
            s.len = 0;
            s.overflow = false;
            int64_t last = now_ms();
            while (!s.ended && now_ms() < give_up) {
                if (cancelled && cancelled()) {
                    stopped = true;
                    break;
                }
                int n = esp_http_client_read(c, buf, sizeof buf);
                if (n > 0) {
                    last = now_ms();
                    feed(&s, buf, n);
                } else if (n == -ESP_ERR_HTTP_EAGAIN) {
                    if (now_ms() - last > STREAM_SILENCE_MS) break;
                } else {
                    break; // closed or failed: reconnect from `after`
                }
            }
        }
        if (c) req_close(c);
        if (!s.ended && !stopped) {
            if (cancelled && cancelled()) stopped = true;
            else vTaskDelay(pdMS_TO_TICKS(700));
        }
    }
    heap_caps_free(s.text);

    if (stopped) {
        char path[64];
        snprintf(path, sizeof path, "/api/runs/%ld/stop", run);
        cJSON_Delete(call(HTTP_METHOD_POST, path, "{}", REQUEST_TIMEOUT_MS, NULL));
        free(s.answer);
        fail("Stopped");
        return NULL;
    }
    if (!s.answer) {
        if (s.problem[0]) fail("%s", s.problem);
        else fail("%s", s.ended ? "The run ended with no answer" : "Still working. Check the thread on your phone");
    }
    return s.answer;
}

// --- text to speech ---

// Reads a WAV as it downloads and plays the samples as they come, so a long sentence starts
// speaking after its first packets rather than after its last.
typedef struct {
    uint8_t head[512];
    size_t head_len;
    bool in_data, bad;
    int rate, channels;
    int16_t pcm[1024];
    size_t carry; // bytes of a split frame waiting at the front of `pcm`
} wav_t;

static uint32_t get32(const uint8_t *p)
{
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}

static void wav_pcm(wav_t *w, const uint8_t *p, size_t n)
{
    const size_t frame = sizeof(int16_t) * (size_t)w->channels;
    while (n) {
        size_t take = sizeof w->pcm - w->carry;
        if (take > n) take = n;
        memcpy((uint8_t *)w->pcm + w->carry, p, take);
        size_t total = w->carry + take, frames = total / frame;
        if (frames && audio_play_write(w->pcm, frames, w->rate, w->channels) != ESP_OK) w->bad = true;
        w->carry = total - frames * frame;
        memmove(w->pcm, (uint8_t *)w->pcm + frames * frame, w->carry);
        p += take;
        n -= take;
    }
}

/** Find the `data` chunk in what has arrived so far. Returns its offset, 0 if not there yet. */
static size_t wav_header(wav_t *w)
{
    if (w->head_len < 12) return 0;
    if (memcmp(w->head, "RIFF", 4) || memcmp(w->head + 8, "WAVE", 4)) {
        w->bad = true;
        return 0;
    }
    for (size_t at = 12; at + 8 <= w->head_len;) {
        uint32_t size = get32(w->head + at + 4);
        if (!memcmp(w->head + at, "data", 4)) return at + 8;
        if (!memcmp(w->head + at, "fmt ", 4)) {
            if (at + 24 > w->head_len) return 0;
            w->channels = w->head[at + 10];
            w->rate = (int)get32(w->head + at + 12);
            // 16-bit PCM only (plain, or the "extensible" wrapper around it).
            if (w->head[at + 22] != 16 || w->channels < 1 || w->channels > 2) w->bad = true;
        }
        at += 8 + size + (size & 1);
    }
    return 0;
}

static void wav_feed(wav_t *w, const uint8_t *p, size_t n)
{
    if (w->in_data) {
        wav_pcm(w, p, n);
        return;
    }
    size_t take = sizeof w->head - w->head_len;
    if (take > n) take = n;
    memcpy(w->head + w->head_len, p, take);
    w->head_len += take;
    size_t data = wav_header(w);
    if (data && w->rate > 0 && !w->bad) {
        w->in_data = true;
        wav_pcm(w, w->head + data, w->head_len - data);
        wav_pcm(w, p + take, n - take);
    } else if (data || w->head_len == sizeof w->head) {
        w->bad = true; // data before fmt, or no data chunk in the first 512 bytes
    }
}

/** Speak one piece. `*cancelled_out` is set when a tap cut it short. */
static bool speak_piece(const char *text, bool (*cancelled)(void), bool *cancelled_out)
{
    static wav_t wav;
    static uint8_t buf[2048];
    char *body = json_body("text", text);
    esp_http_client_handle_t c = req_open(HTTP_METHOD_POST, "/api/voice/speak", "application/json", strlen(body), SPEAK_TIMEOUT_MS);
    bool ok = false;
    if (c && req_write(c, body, strlen(body))) {
        int status = req_status(c);
        if (status == 200) {
            memset(&wav, 0, sizeof wav);
            ok = true;
            for (;;) {
                if (cancelled && cancelled()) {
                    *cancelled_out = true;
                    break;
                }
                int n = esp_http_client_read(c, (char *)buf, sizeof buf);
                if (n <= 0) break;
                wav_feed(&wav, buf, (size_t)n);
                if (wav.bad) {
                    fail("The speech service sent audio this device can't play");
                    ok = false;
                    break;
                }
            }
        } else if (status == 422) {
            ok = true; // "nothing to read aloud": a piece that was all markup. Skip it.
        } else if (status > 0) {
            char *answer = read_all(c);
            cJSON *j = cJSON_Parse(answer ? answer : "");
            const cJSON *error = cJSON_GetObjectItem(j, "error");
            if (cJSON_IsString(error)) fail("%s", error->valuestring);
            else fail("speech answered HTTP %d", status);
            cJSON_Delete(j);
            free(answer);
        }
    }
    if (c) req_close(c);
    free(body);
    return ok;
}

bool api_say(const char *text, bool (*cancelled)(void))
{
    char *body = json_body("text", text);
    cJSON *plan = call(HTTP_METHOD_POST, "/api/voice/plan", body, REQUEST_TIMEOUT_MS, NULL);
    free(body);
    if (!plan) return false;

    bool ok = true, stop = false;
    const cJSON *chunks = cJSON_GetObjectItem(plan, "chunks"), *chunk;
    // An empty plan means the server decided this reply should not be spoken. Stay quiet.
    if (cJSON_GetArraySize(chunks) > 0) {
        if (audio_play_start() != ESP_OK) {
            fail("The speaker did not start");
            ok = false;
        } else {
            // One piece at a time, so there is a pause while the next one is synthesised.
            // The web client fetches ahead to hide that; do the same here if the gap grates.
            cJSON_ArrayForEach(chunk, chunks)
            {
                if (!cJSON_IsString(chunk)) continue;
                ok = speak_piece(chunk->valuestring, cancelled, &stop);
                if (!ok || stop) break;
            }
            audio_play_stop();
        }
    }
    cJSON_Delete(plan);
    return ok;
}
