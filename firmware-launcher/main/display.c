// Display setup, written for speed.
//
// The stock path (Waveshare's board package with Espressif's LVGL adapter) clocks the
// panel at 40 MHz and ignores its frame-finished pulse. The HaloWatch project
// (PopaSpinka/HaloWatch, MIT) showed this panel can do 60 frames a second, with four ideas:
//   1. redraw only the strips that changed, because the panel keeps the picture itself;
//   2. run the bus at 80 MHz;
//   3. start each frame on the panel's frame-finished (TE) pulse so it never tears;
//   4. draw the next strip while the last one is still being sent, on both cores.
// HaloWatch gets there by driving the SPI and DMA hardware registers directly, and its own
// notes say that stalls while Wi-Fi is running. This device has a radio on all the time,
// so the same four ideas are built here on Espressif's supported drivers instead:
// LVGL already redraws only changed areas in strips (1), the bus clock is set below (2),
// the TE pulse gates the first strip of a frame (3), and two strip buffers give the
// first half of (4). Drawing on both cores was tried and dropped: it made no measurable
// difference here. What did matter on the board (2026-12-19, 12 to 58 frames a second):
// keeping each redraw small, pre-drawing what never changes, and compiling for speed.
//
// The start-up commands are Waveshare's, from its board package (Apache-2.0).
#include "display.h"
#include "config.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "driver/spi_master.h"
#include "esp_heap_caps.h"
#include "esp_lcd_co5300.h"
#include "esp_lcd_panel_io.h"
#include "esp_lcd_panel_ops.h"
#include "esp_lcd_touch_cst9217.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "lvgl.h"

#define BAND_BYTES (LCD_RES * BAND_ROWS * 2)
#define TICK_MS    2

static const char *TAG = "display";
static esp_lcd_panel_io_handle_t s_io;
static esp_lcd_panel_handle_t s_panel;
static esp_lcd_touch_handle_t s_touch;
static lv_display_t *s_disp;
static SemaphoreHandle_t s_lock, s_te;
static volatile bool s_frame_start, s_touched;
// Counted so the log can say how fast the screen really is: frames drawn, frames whose
// TE pulse never came, and the longest time LVGL spent on one pass.
static uint32_t s_frames, s_te_missed, s_longest_ms;
static uint32_t s_bands, s_te_wait_us, s_frame_us, s_px;
static int64_t s_frame_began;

static const co5300_lcd_init_cmd_t INIT[] = {
    {0xFE, (uint8_t[]){0x20}, 1, 0},
    {0x19, (uint8_t[]){0x10}, 1, 0},
    {0x1C, (uint8_t[]){0xA0}, 1, 0},
    {0xFE, (uint8_t[]){0x00}, 1, 0},
    {0xC4, (uint8_t[]){0x80}, 1, 0},
    {0x3A, (uint8_t[]){0x55}, 1, 0},                        // 16 bits a pixel
    {0x35, (uint8_t[]){0x00}, 1, 0},                        // TE pulse on
    {0x53, (uint8_t[]){0x20}, 1, 0},
    {0x51, (uint8_t[]){0x00}, 1, 0},                        // dark until the first frame is in
    {0x63, (uint8_t[]){0xFF}, 1, 0},
    {0x2A, (uint8_t[]){0x00, 0x06, 0x01, 0xD7}, 4, 0},
    {0x2B, (uint8_t[]){0x00, 0x00, 0x01, 0xD1}, 4, 600},
    {0x11, NULL, 0, 600},
    {0x29, NULL, 0, 0},
};

static bool on_sent(esp_lcd_panel_io_handle_t io, esp_lcd_panel_io_event_data_t *data, void *ctx) {
    lv_display_flush_ready(s_disp);
    return false;
}

static void IRAM_ATTR on_te(void *arg) {
    BaseType_t woke = pdFALSE;
    xSemaphoreGiveFromISR(s_te, &woke);
    if (woke) portYIELD_FROM_ISR();
}

static void on_frame_start(lv_event_t *e) { s_frame_start = true; s_frame_began = esp_timer_get_time(); }

// The panel only accepts windows that start on an even pixel and end on an odd one.
static void on_invalidate(lv_event_t *e) {
    lv_area_t *a = lv_event_get_param(e);
    a->x1 &= ~1; a->y1 &= ~1;
    a->x2 |= 1; a->y2 |= 1;
}

static void flush(lv_display_t *d, const lv_area_t *a, uint8_t *px) {
    if (s_frame_start) {
        // Start sending just after the panel finishes showing a frame, so the write stays
        // ahead of the panel's own scan. Without the pulse (wrong pin, or TE off) the
        // timeout sends the frame anyway.
        s_frame_start = false;
        xSemaphoreTake(s_te, 0);
        s_frames++;
        int64_t t = esp_timer_get_time();
        if (xSemaphoreTake(s_te, pdMS_TO_TICKS(TE_WAIT_MS)) != pdTRUE) s_te_missed++;
        s_te_wait_us += (uint32_t)(esp_timer_get_time() - t);
    }
    s_bands++; s_px += lv_area_get_size(a);
    if (lv_display_flush_is_last(d)) s_frame_us += (uint32_t)(esp_timer_get_time() - s_frame_began);
    lv_draw_rgb565_swap(px, lv_area_get_size(a));       // the panel wants the high byte first
    esp_lcd_panel_draw_bitmap(s_panel, a->x1, a->y1, a->x2 + 1, a->y2 + 1, px);
}

static void on_touch_pulse(esp_lcd_touch_handle_t tp) { s_touched = true; }

static void read_touch(lv_indev_t *indev, lv_indev_data_t *data) {
    static bool down;
    // The touch chip stops answering while it sleeps, so it is only read after it has
    // signalled, and then until the finger lifts.
    if (!s_touched && !down) { data->state = LV_INDEV_STATE_RELEASED; return; }
    s_touched = false;
    esp_lcd_touch_point_data_t point;
    uint8_t count = 0;
    esp_lcd_touch_read_data(s_touch);
    esp_lcd_touch_get_data(s_touch, &point, &count, 1);
    down = count > 0;
    if (down) { data->point.x = point.x; data->point.y = point.y; }
    data->state = down ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
}

static void tick(void *arg) { lv_tick_inc(TICK_MS); }

static void lvgl_task(void *arg) {
    int64_t report = esp_timer_get_time();
    for (;;) {
        int64_t before = esp_timer_get_time();
        display_lock();
        uint32_t wait = lv_timer_handler();
        display_unlock();
        int64_t now = esp_timer_get_time();
        if ((now - before) / 1000 > s_longest_ms) s_longest_ms = (uint32_t)((now - before) / 1000);
        if (now - report >= 5000000) {
            // Nothing is logged for an idle screen.
            if (s_frames) ESP_LOGI(TAG, "%u frames in 5 s, %u without a TE pulse, longest pass %u ms",
                     (unsigned)s_frames, (unsigned)s_te_missed, (unsigned)s_longest_ms);
            if (s_frames) ESP_LOGD(TAG, "per frame: %u us start to last strip, %u us waiting for TE, %u strips, %u px",
                     (unsigned)(s_frame_us / s_frames), (unsigned)(s_te_wait_us / s_frames), (unsigned)(s_bands / s_frames), (unsigned)(s_px / s_frames));
            s_frames = s_te_missed = s_longest_ms = s_bands = s_te_wait_us = s_frame_us = s_px = 0;
            report = now;
        }
        vTaskDelay(pdMS_TO_TICKS(wait < 1 ? 1 : wait > 5 ? 5 : wait));
    }
}

static void start_panel(void) {
    spi_bus_config_t bus = CO5300_PANEL_BUS_QSPI_CONFIG(PIN_LCD_CLK, PIN_LCD_D0, PIN_LCD_D1, PIN_LCD_D2, PIN_LCD_D3, BAND_BYTES);
    ESP_ERROR_CHECK(spi_bus_initialize(SPI2_HOST, &bus, SPI_DMA_CH_AUTO));
    esp_lcd_panel_io_spi_config_t io = CO5300_PANEL_IO_QSPI_CONFIG(PIN_LCD_CS, on_sent, NULL);
    io.pclk_hz = LCD_CLOCK_HZ;
    ESP_ERROR_CHECK(esp_lcd_new_panel_io_spi((esp_lcd_spi_bus_handle_t)SPI2_HOST, &io, &s_io));
    co5300_vendor_config_t vendor = {
        .init_cmds = INIT,
        .init_cmds_size = sizeof INIT / sizeof *INIT,
        .flags = {.use_qspi_interface = 1},
    };
    esp_lcd_panel_dev_config_t panel = {
        .reset_gpio_num = PIN_LCD_RST,
        .rgb_ele_order = LCD_RGB_ELEMENT_ORDER_RGB,
        .bits_per_pixel = 16,
        .vendor_config = &vendor,
    };
    ESP_ERROR_CHECK(esp_lcd_new_panel_co5300(s_io, &panel, &s_panel));
    // The visible area starts six columns into the panel's memory.
    ESP_ERROR_CHECK(esp_lcd_panel_set_gap(s_panel, 6, 0));
    ESP_ERROR_CHECK(esp_lcd_panel_reset(s_panel));
    ESP_ERROR_CHECK(esp_lcd_panel_init(s_panel));
    ESP_ERROR_CHECK(esp_lcd_panel_disp_on_off(s_panel, true));

    gpio_config_t te = {.pin_bit_mask = 1ULL << PIN_LCD_TE, .mode = GPIO_MODE_INPUT, .intr_type = GPIO_INTR_POSEDGE};
    ESP_ERROR_CHECK(gpio_config(&te));
    gpio_install_isr_service(0);
    ESP_ERROR_CHECK(gpio_isr_handler_add(PIN_LCD_TE, on_te, NULL));
}

static void start_touch(void) {
    i2c_master_bus_handle_t bus;
    i2c_master_bus_config_t bus_cfg = {
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .i2c_port = I2C_NUM_0,
        .sda_io_num = PIN_I2C_SDA,
        .scl_io_num = PIN_I2C_SCL,
    };
    esp_lcd_panel_io_handle_t io;
    esp_lcd_panel_io_i2c_config_t io_cfg = ESP_LCD_TOUCH_IO_I2C_CST9217_CONFIG();
    io_cfg.scl_speed_hz = 400000;
    // Waveshare mounts the touch layer rotated half a turn against the panel.
    esp_lcd_touch_config_t cfg = {
        .x_max = LCD_RES, .y_max = LCD_RES,
        .rst_gpio_num = PIN_TOUCH_RST, .int_gpio_num = PIN_TOUCH_INT,
        .flags = {.mirror_x = 1, .mirror_y = 1},
    };
    // A dead touch layer should not stop the screen: the BOOT button still works.
    if (i2c_new_master_bus(&bus_cfg, &bus) != ESP_OK ||
        esp_lcd_new_panel_io_i2c(bus, &io_cfg, &io) != ESP_OK ||
        esp_lcd_touch_new_i2c_cst9217(io, &cfg, &s_touch) != ESP_OK) {
        ESP_LOGE(TAG, "touch did not start");
        s_touch = NULL;
        return;
    }
    esp_lcd_touch_register_interrupt_callback(s_touch, on_touch_pulse);
    lv_indev_t *indev = lv_indev_create();
    lv_indev_set_type(indev, LV_INDEV_TYPE_POINTER);
    lv_indev_set_read_cb(indev, read_touch);
}

void display_start(void) {
    s_lock = xSemaphoreCreateRecursiveMutex();
    s_te = xSemaphoreCreateBinary();

    lv_init();
    s_disp = lv_display_create(LCD_RES, LCD_RES);
    lv_display_set_color_format(s_disp, LV_COLOR_FORMAT_RGB565);
    // Internal RAM, not the external chip: the SPI driver sends straight from these.
    void *a = heap_caps_malloc(BAND_BYTES, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    void *b = heap_caps_malloc(BAND_BYTES, MALLOC_CAP_DMA | MALLOC_CAP_INTERNAL);
    assert(a && b);
    lv_display_set_buffers(s_disp, a, b, BAND_BYTES, LV_DISPLAY_RENDER_MODE_PARTIAL);
    lv_display_set_flush_cb(s_disp, flush);
    lv_display_add_event_cb(s_disp, on_invalidate, LV_EVENT_INVALIDATE_AREA, NULL);
    lv_display_add_event_cb(s_disp, on_frame_start, LV_EVENT_REFR_START, NULL);
    // LVGL starts a frame on its own 16 ms clock and the frame then waits for the panel's
    // pulse, which comes on a different 16 ms clock. Together they settled on every second
    // pulse: 32 frames a second on the board. Checking twice as often lets the pulse set
    // the pace instead.
    lv_timer_set_period(lv_display_get_refr_timer(s_disp), 8);

    start_panel();
    start_touch();

    const esp_timer_create_args_t timer = {.callback = tick, .name = "lv_tick"};
    esp_timer_handle_t handle;
    ESP_ERROR_CHECK(esp_timer_create(&timer, &handle));
    ESP_ERROR_CHECK(esp_timer_start_periodic(handle, TICK_MS * 1000));
    // Core 1, away from the radio stacks on core 0.
    xTaskCreatePinnedToCore(lvgl_task, "lvgl", 8192, NULL, 4, NULL, 1);
}

void display_lock(void) { xSemaphoreTakeRecursive(s_lock, portMAX_DELAY); }
void display_unlock(void) { xSemaphoreGiveRecursive(s_lock); }

void display_brightness(int percent) {
    uint8_t value = (uint8_t)((percent < 0 ? 0 : percent > 100 ? 100 : percent) * 255 / 100);
    // Command 0x51, wrapped the way the panel's four-wire mode wants it.
    esp_lcd_panel_io_tx_param(s_io, 0x02005100, &value, 1);
}
