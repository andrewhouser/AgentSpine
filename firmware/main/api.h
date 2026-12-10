// The AgentSpine routes the device uses. Every one already existed for the web and Mac
// clients; the server needed no change for tap-to-talk.
#pragma once
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/** Why the last call failed, short enough for the screen. */
const char *api_error(void);

typedef struct {
    bool listen_ready, speak_ready;
    char reason[96];    // why not, when one of them is false
    char wake_word[48]; // the server's VOICE_WAKE_WORD
} voice_status_t;

/** GET /api/voice. False when the server could not be reached. */
bool api_voice_status(voice_status_t *out);

/**
 * POST /api/voice/listen?mode=turn with the recording as a WAV. Returns the transcript
 * (caller frees), "" when nothing but noise was heard, NULL on failure.
 */
char *api_listen(const int16_t *pcm, size_t samples, const char *wake_word);

/** POST /api/conversations. The new thread's id, or 0. */
long api_new_conversation(void);
/** POST /api/conversations/:id/messages. The run id; 0 on failure; -1 when that thread is gone. */
long api_send(long conversation, const char *task);

/**
 * Follow /api/runs/:id/stream until the run ends. Returns the answer (caller frees) or NULL.
 * `cancelled` is polled every few seconds; when it says yes the run is asked to stop.
 * `on_note` gets a short line for the screen when the run does something worth showing.
 */
char *api_wait_answer(long run, bool (*cancelled)(void), void (*on_note)(const char *note));

/**
 * POST /api/voice/plan then /api/voice/speak for each piece, played as it arrives.
 * False on failure; a cancel is not a failure.
 */
bool api_say(const char *text, bool (*cancelled)(void));
