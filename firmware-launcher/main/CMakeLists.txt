idf_component_register(
    SRCS main.c display.c ui.c home.c clock.c clockface.c stopwatch.c
    INCLUDE_DIRS .
    REQUIRES nvs_flash app_update esp_partition esp_timer esp_lcd esp_driver_gpio esp_driver_spi esp_driver_i2c
)
